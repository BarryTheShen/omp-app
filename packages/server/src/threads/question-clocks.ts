import { join } from "node:path";
import { questionTypeKey, WorkThreadId, type WorkThreadQuestionClocks } from "@omp-app/contracts";
import { z } from "zod";
import { readKeptEntries, writeFileAtomic } from "../modules/A1/fs";
import { readEta } from "./etas";
import type { PutAway } from "./put-away";
import { WorkThreadRefused, type WorkThreadStore } from "./store";

/**
 * The questions that go ahead by themselves (`WorkThreadQuestionClock`): a choice that can be taken back, on which its chat
 * goes on with the option it recommended when the person has not answered in time. Answered, put away, stopped by the
 * person or its thread closed, a question has no clock any more. Kept beside the threads, not in their timelines, as the
 * types are.
 */
const FILE = "question-clocks.json";
const HOUR = 60 * 60_000;
const SOONEST_MS = HOUR;
const LATEST_MS = 14 * 24 * HOUR;
/** The clocks are looked at this often: a timer stands still while the computer sleeps. One that failed is tried again then. */
const AGAIN_MS = 60_000;

const Clock = z.object({
  thread: WorkThreadId,
  ask: z.string(),
  question: z.string(),
  at: z.number(),
  /** The option it goes on with, as the question words it, and how that is taken back. */
  pick: z.string(),
  undo: z.string(),
});
export type QuestionClock = z.infer<typeof Clock>;

/** When a question goes ahead, from what its chat wrote ("24h"); refuses, in words, a time too soon or too late. */
export function readAfter(written: string, now: number): number {
  let at: number | null = null;
  try {
    at = readEta(written, now);
  } catch {
    // Said below, with the form it takes.
  }
  if (at === null || at - now < SOONEST_MS - AGAIN_MS || at - now > LATEST_MS)
    throw new WorkThreadRefused('after: from "1h" to "14d"');
  return at;
}

export class QuestionClocks {
  readonly #store: WorkThreadStore;
  readonly #away: PutAway | undefined;
  readonly #now: () => number;
  readonly #stops: readonly (() => void)[];
  readonly #listeners = new Set<() => void>();
  #clocks: readonly QuestionClock[] = [];
  /** What this version cannot read of the file: written back as it was. */
  #unread: readonly unknown[] = [];
  #goAhead: ((clock: QuestionClock) => Promise<void>) | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #going = false;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(store: WorkThreadStore, away: PutAway | undefined, now: () => number) {
    this.#store = store;
    this.#away = away;
    this.#now = now;
    const stopThreads = store.subscribe((summary, entry) => {
      // The app's own answer is the clock's: it is over once its chat has heard of it.
      if (entry?.type === "answer" && entry.by.kind !== "app")
        this.#forget((each) => isOf(each, summary.id, entry.ask, entry.questionId));
      // "If you say nothing": what the person writes in the thread may be their answer, which its chat reads.
      else if (
        (entry?.type === "message" && entry.by.kind === "person") ||
        (entry?.type === "state" && summary.state === "closed")
      )
        this.#forget((each) => each.thread === summary.id);
    });
    this.#stops = [stopThreads, ...(away === undefined ? [] : [away.subscribe(this.#putAway)])];
  }

  /** What is kept in the threads' folder; a question whose clock it cannot read waits for the person. */
  static async open(
    store: WorkThreadStore,
    away?: PutAway,
    now: () => number = Date.now,
  ): Promise<QuestionClocks> {
    const clocks = new QuestionClocks(store, away, now);
    const kept = await readKeptEntries(join(store.folder, FILE), "list", Clock);
    clocks.#clocks = kept?.read.map(([, each]) => each) ?? [];
    clocks.#unread = kept?.unread.map(([, each]) => each) ?? [];
    return clocks;
  }

  /** From now on `goAhead` is called for each question whose time came, also for those that came while it was off. */
  start(goAhead: (clock: QuestionClock) => Promise<void>): void {
    this.#goAhead = goAhead;
    this.#wait();
  }

  close(): void {
    for (const stop of this.#stops) stop();
    this.#listeners.clear();
    this.#goAhead = null;
    clearTimeout(this.#timer);
  }

  /** `changed`: a question has a clock, or has none any more. */
  subscribe(changed: () => void): () => void {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  }

  of(thread: WorkThreadId, ask: string, question: string): QuestionClock | undefined {
    return this.#clocks.find((each) => isOf(each, thread, ask, question));
  }

  /** The clocks that run, for the apps. */
  all(): WorkThreadQuestionClocks {
    const all: WorkThreadQuestionClocks = {};
    for (const { thread, ask, question, at, pick, undo } of this.#clocks)
      all[thread] = { ...all[thread], [questionTypeKey(ask, question)]: { at, pick, undo } };
    return all;
  }

  /** The chat that asked said which of its questions go ahead. */
  async set(clocks: readonly QuestionClock[]): Promise<void> {
    if (clocks.length === 0) return;
    const others = this.#clocks.filter((each) =>
      clocks.every((clock) => !isOf(each, clock.thread, clock.ask, clock.question)),
    );
    await this.#keep([...others, ...clocks]);
  }

  /** The person wants to answer it themselves. */
  async stop(thread: WorkThreadId, ask: string, question: string): Promise<void> {
    await this.#forget((each) => isOf(each, thread, ask, question));
  }

  readonly #putAway = (): void => {
    void this.#forget(
      (each) => this.#away?.until(each.thread, each.ask, each.question) !== undefined,
    );
  };

  #forget(gone: (each: QuestionClock) => boolean): Promise<unknown> {
    this.#unread = this.#unread.filter((each) => !gone((each ?? {}) as QuestionClock));
    const left = this.#clocks.filter((each) => !gone(each));
    return left.length === this.#clocks.length ? Promise.resolve() : this.#keep(left);
  }

  #wait(ms = 0): void {
    clearTimeout(this.#timer);
    if (this.#goAhead === null || this.#clocks.length === 0) return;
    const next = Math.min(...this.#clocks.map(({ at }) => at));
    const wait = Math.min(AGAIN_MS, Math.max(ms, next - this.#now()));
    this.#timer = setTimeout(() => void this.#look(), wait);
    this.#timer.unref?.();
  }

  async #look(): Promise<void> {
    if (this.#going) return;
    this.#going = true;
    let failed = false;
    for (const clock of this.#clocks.filter(({ at }) => at <= this.#now())) {
      // Answered or stopped while one before it went ahead.
      if (!this.#clocks.includes(clock)) continue;
      try {
        await this.#goAhead?.(clock);
        await this.#forget((each) => each === clock);
      } catch {
        failed = true;
      }
    }
    this.#going = false;
    this.#wait(failed ? AGAIN_MS : 0);
  }

  /** One write after another, each the newest state. */
  async #keep(clocks: readonly QuestionClock[]): Promise<void> {
    this.#clocks = clocks;
    if (!this.#going) this.#wait();
    for (const listener of [...this.#listeners]) listener();
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(
          join(this.#store.folder, FILE),
          `${JSON.stringify([...this.#clocks, ...this.#unread])}\n`,
        ),
      );
    await this.#writing;
  }
}

const isOf = (each: QuestionClock, thread: WorkThreadId, ask: string, question: string): boolean =>
  each.thread === thread && each.ask === ask && each.question === question;
