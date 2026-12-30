/**
 * What the memory's server is still to be given: a file each, written before it is sent and gone once the server has it. A
 * server that is away is tried again, ever more rarely, by whichever chat's program runs: the one that wrote a file may
 * have ended long since.
 *
 * One program at a time hands over, oldest first, so what was said later is never overwritten by what was said before it.
 * One that ends before the server's answer leaves the file: it is sent again, and the server puts it in its own place
 * (`document_id`).
 */
import type { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { lockFile } from "../process/file-lock";

/** A server that is away is asked again after so long at first, then after twice as long each time. */
const AGAIN_MS = 5_000;
const LONGEST_MS = 30 * 60_000;

/** The server will not have this one, however often it is sent. */
export class Refused extends Error {}

export interface OutboxOptions<Kept> {
  /** Of this server's bank alone. */
  readonly folder: string;
  /** Hands one over: fails with `Refused` where it is not to be sent again. */
  readonly send: (kept: Kept) => Promise<void>;
  readonly log: (message: string) => void;
  readonly againMs?: number;
}

export class Outbox<Kept> {
  readonly #of: OutboxOptions<Kept>;
  #handing: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** How often in a row the server was away. */
  #failures = 0;

  constructor(of: OutboxOptions<Kept>) {
    this.#of = of;
  }

  /** Has it on the disk as this returns. `id`: what it is, for a later one to take its place. */
  keep(id: string, kept: Kept): void {
    const { folder } = this.#of;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    // By their names they stand in the order they were written.
    const name = `${Bun.randomUUIDv7()}.${Bun.hash(id).toString(36)}`;
    const path = join(folder, name);
    writeFileSync(path, JSON.stringify(kept), { mode: 0o600, flush: true });
    renameSync(path, `${path}.json`);
  }

  /** Hands over all there is; settles once the server has it, or did not take it now. */
  handOver(): Promise<void> {
    this.#handing ??= this.#handAll();
    return this.#handing;
  }

  async #handAll(): Promise<void> {
    // Only once `handOver` knows of it: with nothing there it would be over before.
    await null;
    clearTimeout(this.#timer);
    let lock: Database | null = null;
    try {
      if (this.#files().length === 0) return;
      lock = lockFile(join(this.#of.folder, "lock"));
      if (lock === null) return this.#later();
      for (let [file] = this.#files(); file !== undefined; [file] = this.#files())
        await this.#handOne(file);
      this.#failures = 0;
    } catch (error) {
      if (++this.#failures === 1)
        this.#of.log(`memory: kept until it can be stored: ${(error as Error).message}`);
      this.#later();
    } finally {
      lock?.close();
      this.#handing = undefined;
    }
  }

  async #handOne(name: string): Promise<void> {
    const { folder, send, log } = this.#of;
    const path = join(folder, name);
    const [, what] = name.split(".");
    const newer = this.#files().some((each) => each > name && each.split(".")[1] === what);
    if (!newer)
      try {
        await send(JSON.parse(readFileSync(path, "utf8")) as Kept);
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        log(`memory: not stored: ${error.message}`);
      }
    rmSync(path, { force: true });
  }

  #later(): void {
    const { againMs = AGAIN_MS } = this.#of;
    const wait = Math.min(LONGEST_MS, againMs * 2 ** Math.max(0, this.#failures - 1));
    this.#timer = setTimeout(() => void this.handOver(), wait);
    this.#timer.unref();
  }

  /** Those that wait, the oldest first. */
  #files(): string[] {
    try {
      return readdirSync(this.#of.folder)
        .filter((name) => name.endsWith(".json"))
        .sort();
    } catch {
      return [];
    }
  }
}
