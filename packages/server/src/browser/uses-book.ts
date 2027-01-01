/**
 * Which chats use the person's own browser, and which tabs are whose (`<app data>/browser-uses.json`): what the person
 * answered outlives the line to the browser, the browser itself and the server.
 */
import { join } from "node:path";
import { ThreadId } from "@omp-app/contracts";
import { z } from "zod";
import type { Logger } from "../logging";
import { readKeptList, writeKept } from "../modules/A1/fs";

const KeptTab = z.object({
  /** The tab's own part of the relay's name for it (`tabOf`). */
  id: z.string(),
  /** The chat opened it; otherwise the person did. */
  opened: z.boolean(),
  /** When the chat last did something in it. */
  at: z.number(),
  /** It stays when the chat is finished: the person used it, or the chat brought it to the front for them. */
  kept: z.boolean(),
  /** The chat entered something into the page that is there now, or into a frame of another site in it. */
  entered: z.enum(["page", "frame"]).nullable(),
});
export type KeptTab = z.infer<typeof KeptTab>;

const KeptUse = z.object({
  chat: ThreadId,
  /**
   * What the person said: for its task, always, or no; that they stopped it, for good or (`halted`, one that is always
   * allowed) until they write in the chat; null while they have not answered.
   */
  answer: z.enum(["task", "always", "no", "stopped", "halted"]).nullable(),
  /** When they said so, or were asked. */
  since: z.number(),
  /** When the chat last did something there. */
  usedAt: z.number(),
  /** The person has taken the browser over from it: what it calls there waits. */
  paused: z.boolean(),
  /** What the chat was told to wait for, and is told of once it is there. */
  waits: z.enum(["answer", "browser", "tab"]).nullable(),
  /** What the chat was doing when it asked, in its own words. */
  reason: z.string().nullable(),
  /** The one the chat did something in last comes last. */
  tabs: z.array(KeptTab),
  /** When the chat was finished there, and how many of its tabs were closed then; those in `tabs` stayed. */
  finished: z.object({ at: z.number(), closed: z.number() }).nullable(),
});
export type KeptUse = z.infer<typeof KeptUse>;

export class UsesBook {
  readonly #path: string;
  readonly #logger: Logger | undefined;
  #uses: ReadonlyMap<ThreadId, KeptUse>;
  #writing: Promise<void> | null = null;
  #dirty = false;

  private constructor(path: string, uses: readonly KeptUse[], logger?: Logger) {
    this.#path = path;
    this.#uses = new Map(uses.map((use) => [use.chat, use]));
    this.#logger = logger;
  }

  static async open(appDataDir: string, logger?: Logger): Promise<UsesBook> {
    const path = join(appDataDir, "browser-uses.json");
    const read = await readKeptList(path, "uses", (each) => KeptUse.safeParse(each).data);
    if (read.damaged) logger?.warn("browser_uses.some_not_read", { read: read.entries.length });
    return new UsesBook(path, read.entries, logger);
  }

  list(): readonly KeptUse[] {
    return [...this.#uses.values()];
  }

  get(chat: ThreadId): KeptUse | undefined {
    return this.#uses.get(chat);
  }

  put(use: KeptUse): void {
    this.#uses = new Map(this.#uses).set(use.chat, use);
    this.#save();
  }

  remove(chat: ThreadId): void {
    const uses = new Map(this.#uses);
    if (!uses.delete(chat)) return;
    this.#uses = uses;
    this.#save();
  }

  /** Settles once what is known is on disk. */
  async settled(): Promise<void> {
    await this.#writing;
  }

  #save(): void {
    this.#dirty = true;
    this.#writing ??= (async () => {
      while (this.#dirty) {
        this.#dirty = false;
        await writeKept(this.#path, { uses: this.list() }).catch((error: unknown) =>
          this.#logger?.warn("browser_uses.not_saved", { error: String(error) }),
        );
      }
      this.#writing = null;
    })();
  }
}
