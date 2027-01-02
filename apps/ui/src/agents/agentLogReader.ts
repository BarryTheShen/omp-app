import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { SubagentReadResult } from "@omp-app/contracts";

/** How long after a read of a running subagent's transcript it is read again. */
export const POLL_MS = 1200;

/** The part of a log held: its file, where the part starts and ends, and its entries. */
export interface LogPosition {
  readonly file: string;
  readonly start: number;
  readonly nextByte: number;
  readonly entries: readonly SessionEntry[];
}

export type LogPage = { readonly fromByte: number } | { readonly before?: number };

export interface LogSource {
  readonly file: string;
  /** One page: what was written from `fromByte` on, or the part before `before` (the newest without it). */
  readonly page: (read: LogPage) => Promise<SubagentReadResult>;
  /** What was read of it so far, kept by its view: another reader goes on from there. */
  readonly held: { current: LogPosition | null };
  readonly shown: (at: LogPosition) => void;
  readonly failed: (why: unknown | null) => void;
  readonly older: (now: "loading" | "failed") => void;
}

export const entriesOf = (page: SubagentReadResult): readonly SessionEntry[] =>
  page.entries as unknown as readonly SessionEntry[];

/**
 * Reads a subagent's transcript, one page at a time: its newest part, then what is written after, again
 * {@link POLL_MS} after the last read ended while the agent runs. It asked every 1.2 s before, whatever was still on its
 * way: on a line that takes 0.9 s there and back the log was 30 s behind after a minute, and an older part wanted by the
 * reader waited behind all of that. Older parts go before the next page of news.
 */
export class AgentLogReader {
  readonly #source: LogSource;
  readonly #running: boolean;
  #stopped = false;
  #reading = false;
  #newsDue = true;
  #olderWanted = false;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(source: LogSource, running: boolean) {
    this.#source = source;
    this.#running = running;
    void this.#read();
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  loadOlder(): void {
    const at = this.#source.held.current;
    if (at === null || at.start === 0) return;
    this.#olderWanted = true;
    this.#source.older("loading");
    void this.#read();
  }

  async #read(): Promise<void> {
    if (this.#reading) return;
    this.#reading = true;
    while (!this.#stopped && (this.#olderWanted || this.#newsDue)) {
      if (this.#olderWanted) {
        this.#olderWanted = false;
        await this.#readOlder();
      } else {
        this.#newsDue = await this.#readNews();
        if (!this.#newsDue) this.#readAgainLater();
      }
    }
    this.#reading = false;
  }

  #readAgainLater(): void {
    if (!this.#running || this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#newsDue = true;
      void this.#read();
    }, POLL_MS);
  }

  /** Reads one page of what was written since; whether there may be more of it. */
  async #readNews(): Promise<boolean> {
    const { file, held, page, shown, failed } = this.#source;
    try {
      const at = held.current;
      const next = at?.file === file ? await page({ fromByte: at.nextByte }) : null;
      if (this.#stopped) return false;
      if (at === null || next === null || next.reset) {
        // Not read yet, or the file was replaced: its newest part.
        const newest = await page({});
        if (this.#stopped) return false;
        const { fromByte, nextByte } = newest;
        held.current = { file, start: fromByte, nextByte, entries: entriesOf(newest) };
        failed(null);
        shown(held.current);
        return false;
      }
      const fresh = entriesOf(next);
      const entries = fresh.length > 0 ? [...at.entries, ...fresh] : at.entries;
      held.current = { ...at, nextByte: next.nextByte, entries };
      failed(null);
      if (fresh.length > 0) shown(held.current);
      // It comes in pages: the last one brings no more bytes.
      return next.nextByte > next.fromByte;
    } catch (why) {
      if (!this.#stopped) failed(why);
      return false;
    }
  }

  async #readOlder(): Promise<void> {
    const { file, held, page, shown, older } = this.#source;
    const at = held.current;
    if (at === null || at.file !== file) return;
    try {
      const before = await page({ before: at.start });
      if (this.#stopped) return;
      held.current = {
        ...at,
        start: before.fromByte,
        entries: [...entriesOf(before), ...at.entries],
      };
      shown(held.current);
    } catch {
      if (!this.#stopped) older("failed");
    }
  }
}
