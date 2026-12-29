/**
 * The person's sign-ins, which pi keeps in one file (`~/.pi/agent/auth.json`), its own terminal program too: the one thing
 * of the person's pi folder that a chat reads. Read anew each time, as another program may have renewed a token since; and
 * changed under the lock pi takes, or two would renew the same token, which can be spent once.
 *
 * pi runs a key that begins with `!` as a command. None of those counts here: whoever can write the file could have any
 * chat run anything.
 */
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname } from "node:path";
import type { Credential, CredentialInfo, CredentialStore } from "@earendil-works/pi-ai";
import { lock } from "proper-lockfile";
import { writeFileAtomic } from "../../modules/A1/fs/atomic-file";
import { signInsOf } from "./signed-in";

type Stored = Record<string, Credential>;

const isCommand = (credential: Credential | undefined): boolean =>
  credential?.type === "api_key" && credential.key?.startsWith("!") === true;

export class SignIns implements CredentialStore {
  readonly #path: string;
  /** What the providers took no longer, by the provider. */
  readonly #refused = new Map<string, Promise<Credential | undefined>>();

  constructor(path: string) {
    this.#path = path;
  }

  async read(provider: string): Promise<Credential | undefined> {
    const credential = (await this.#stored())[provider];
    return isCommand(credential) ? undefined : credential;
  }

  /** The provider took its sign-in no longer: it ended, wherever it was ended. */
  refused(provider: string): void {
    this.#refused.set(provider, this.read(provider));
  }

  /** Somebody signed in to the provider again, with the same key perhaps: it is asked once more. */
  renewed(provider: string): void {
    this.#refused.delete(provider);
  }

  /** Whether what is stored for the provider is what it took no longer. */
  async isRefused(provider: string): Promise<boolean> {
    const refused = await this.#refused.get(provider);
    return refused !== undefined && Bun.deepEquals(refused, await this.read(provider));
  }

  async list(): Promise<readonly CredentialInfo[]> {
    return Object.entries(await this.#stored())
      .filter(([, credential]) => !isCommand(credential))
      .map(([providerId, { type }]) => ({ providerId, type }));
  }

  modify(
    provider: string,
    change: (current: Credential | undefined) => Promise<Credential | undefined>,
  ): Promise<Credential | undefined> {
    return this.#locked(async (stored) => {
      const next = await change(stored[provider]);
      if (next === undefined) return stored[provider];
      await this.#write({ ...stored, [provider]: next });
      return next;
    });
  }

  async delete(provider: string): Promise<void> {
    await this.#locked(async ({ [provider]: gone, ...rest }) => {
      if (gone !== undefined) await this.#write(rest);
    });
  }

  async #stored(): Promise<Stored> {
    const text = await readFile(this.#path, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "{}";
      throw error;
    });
    return JSON.parse(text.trim() === "" ? "{}" : text) as Stored;
  }

  async #locked<Done>(work: (stored: Stored) => Promise<Done>): Promise<Done> {
    await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
    await writeFile(this.#path, "{}", { mode: 0o600, flag: "wx" }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      },
    );
    const release = await lock(this.#path, {
      stale: 30_000,
      retries: { retries: 60, minTimeout: 20, maxTimeout: 1_000 },
    });
    try {
      return await work(await this.#stored());
    } finally {
      await release();
    }
  }

  /** Whole or not at all: half a file would sign the person out everywhere. A link to it stays one. */
  async #write(stored: Stored): Promise<void> {
    await writeFileAtomic(await realpath(this.#path), JSON.stringify(stored, null, 2));
  }
}

/** Those of the person this program runs for. */
export const signIns = new SignIns(signInsOf(homedir()));
