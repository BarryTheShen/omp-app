/**
 * What chats and agents do only after the user's own yes, as lines (`<app data>/seal/your-yes.json`), told to every chat
 * as it starts (`note.ts`). Only the user changes them, and they stand under the server's seal: once a program changed
 * the file, the app's own list holds until the user saves one again.
 */
import { join } from "node:path";
import { AppFailure, type YourYes } from "@omp-app/contracts";
import { z } from "zod";
import type { Logger } from "../logging";
import { readKept, writeKept } from "../modules/A1/fs";
import type { Seal } from "./seal";

/** What needs the user's yes until they say otherwise. */
export const STANDARD: readonly string[] = [
  "Money, accounts and passwords",
  "Sending or publishing anything outside",
  "Deleting your data",
  "Changing an agent's permissions, budget and rules",
  "Changing or shutting down a computer",
  "Changing the direction of a project",
];

/** `seal`: null for one saved while no device was paired. */
const Kept = z.object({ lines: z.array(z.string()), seal: z.string().nullable() });
type Kept = z.infer<typeof Kept>;

const textOf = (lines: readonly string[]): string => JSON.stringify(["your yes", ...lines]);

/** Refuses what only the user may do, when it does not come from them (`Seal.counts`). */
export function refuseOthers(isUser: boolean, what: string): void {
  if (isUser) return;
  throw new AppFailure({
    code: "permission",
    message: `${what} on one of your devices. This page is not verified as yours (Settings → App → Devices).`,
    retryable: false,
  });
}

export interface YourYesOptions {
  readonly appDataDir: string;
  readonly seal: Pick<Seal, "counts" | "holds" | "sign" | "whenNew">;
  readonly logger?: Logger;
}

export class YourYesList {
  readonly #path: string;
  readonly #seal: YourYesOptions["seal"];
  readonly #listeners = new Set<(now: YourYes) => void>();
  /** The user's own list; null while they made none, or it is lost. */
  #lines: readonly string[] | null = null;
  #lost = false;
  #changedAt = 0;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor({ appDataDir, seal }: YourYesOptions) {
    this.#path = join(appDataDir, "seal", "your-yes.json");
    this.#seal = seal;
  }

  static async open(options: YourYesOptions): Promise<YourYesList> {
    const list = new YourYesList(options);
    const { seal } = options;
    const kept = await readKept(list.#path, null, (saved) => Kept.parse(saved)).catch(
      (): Kept => ({ lines: [], seal: "" }),
    );
    list.#lines = kept?.lines ?? null;
    // Under a new seal it stands as it is found, as what the user wrote before does.
    let isNew = false;
    seal.whenNew(() => {
      isNew = true;
      if (list.#lines !== null) list.#write(list.#lines);
    });
    // With the new seal before the server goes on: a start after one that ended in between took the list for another's.
    await list.#writing.catch((error: unknown) =>
      options.logger?.warn("your_yes.not_sealed", { error: String(error) }),
    );
    if (
      kept !== null &&
      !isNew &&
      !seal.counts(null) &&
      !seal.holds(textOf(kept.lines), kept.seal ?? "")
    ) {
      list.#lines = null;
      list.#lost = true;
      options.logger?.warn("your_yes.changed_by_another");
    }
    return list;
  }

  get lines(): readonly string[] {
    return this.#lines ?? STANDARD;
  }

  /** When the user last changed it, since the server started: a chat kept ready from before was told the old one. */
  get changedAt(): number {
    return this.#changedAt;
  }

  read(): YourYes {
    return { lines: [...this.lines], standard: [...STANDARD], lost: this.#lost };
  }

  /** The user's list from now on; the caller checked that it is the user who says so. */
  async save(lines: readonly string[]): Promise<void> {
    this.#write(lines);
    this.#lines = lines;
    this.#lost = false;
    await this.#writing;
    this.#changedAt = Date.now();
    for (const listener of this.#listeners) listener(this.read());
  }

  subscribe(listener: (now: YourYes) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #write(lines: readonly string[]): void {
    const seal = this.#seal.counts(null) ? null : this.#seal.sign(textOf(lines));
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() => writeKept(this.#path, { lines, seal }));
  }
}
