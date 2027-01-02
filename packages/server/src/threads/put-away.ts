import { join } from "node:path";
import { WorkThreadId, type WorkThreadSummary } from "@omp-app/contracts";
import { z } from "zod";
import { readKeptEntries, writeFileAtomic } from "../modules/A1/fs";
import type { WorkThreadStore } from "./store";

/**
 * The questions the person put away until a time, for every device (`A0.threads.putAway`). Kept beside the threads, not
 * in their timelines: a new kind of entry makes an app from before refuse the thread. A question whose time came waits
 * again and stays here until it is answered: its thread is not one nobody came back to (`setAsideNow`).
 */
const FILE = "away.json";
/** A timer cannot wait longer than 24 days: one to a later time is set again on the way. */
const LONGEST_WAIT_MS = 24 * 60 * 60_000;

const Away = z.object({
  thread: WorkThreadId,
  ask: z.string(),
  question: z.string(),
  until: z.number(),
  /** Its time came, and the person was told. */
  told: z.literal(true).optional(),
});
export type Away = z.infer<typeof Away>;

/** The notification that questions are back: the question itself for one, their threads for more. */
export function backMessage(
  store: WorkThreadStore,
  back: readonly Away[],
): { readonly title: string; readonly body: string } {
  const titleOf = (thread: WorkThreadId): string => store.read(thread)?.summary.title ?? "";
  const [first] = back;
  if (back.length === 1 && first !== undefined) {
    const asked = store
      .askOf(first.thread, first.ask)
      ?.questions.find((question) => question.id === first.question);
    return { title: `Waiting again: ${titleOf(first.thread)}`, body: asked?.question ?? "" };
  }
  return {
    title: `${back.length} questions are waiting again`,
    body: [...new Set(back.map((each) => titleOf(each.thread)))].join(", "),
  };
}

export class PutAway {
  readonly #store: WorkThreadStore;
  readonly #now: () => number;
  readonly #stopHearing: () => void;
  #away: readonly Away[] = [];
  /** What this version cannot read of the file: written back as it was. */
  #unread: readonly unknown[] = [];
  readonly #listeners = new Set<() => void>();
  #onBack: ((back: readonly Away[]) => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(store: WorkThreadStore, now: () => number) {
    this.#store = store;
    this.#now = now;
    // Answered, or its thread closed: nothing is left to come back to.
    this.#stopHearing = store.subscribe((summary, entry) => {
      if (entry?.type === "answer")
        this.#forget(
          (each) =>
            each.thread === summary.id &&
            each.ask === entry.ask &&
            each.question === entry.questionId,
        );
      else if (entry?.type === "state" && summary.state === "closed")
        this.#forget((each) => each.thread === summary.id);
    });
  }

  /** What is kept in the threads' folder; what it cannot read of it stays in the file. */
  static async open(store: WorkThreadStore, now: () => number = Date.now): Promise<PutAway> {
    const away = new PutAway(store, now);
    const kept = await readKeptEntries(join(store.folder, FILE), "list", Away);
    away.#away = kept?.read.map(([, each]) => each) ?? [];
    away.#unread = kept?.unread.map(([, each]) => each) ?? [];
    return away;
  }

  /** From now on `onBack` hears of the questions whose time came, each once; also of those that came while it was off. */
  start(onBack: (back: readonly Away[]) => void): void {
    this.#onBack = onBack;
    this.#wait();
  }

  /** `changed`: a question was put away, or waits again. */
  subscribe(changed: () => void): () => void {
    this.#listeners.add(changed);
    return () => void this.#listeners.delete(changed);
  }

  close(): void {
    this.#stopHearing();
    this.#listeners.clear();
    this.#onBack = null;
    clearTimeout(this.#timer);
  }

  /** Until when a question is put away; undefined for one that waits. */
  until(thread: WorkThreadId, ask: string, question: string): number | undefined {
    const now = this.#now();
    return this.#away.find(
      (each) =>
        each.thread === thread &&
        each.ask === ask &&
        each.question === question &&
        each.until > now,
    )?.until;
  }

  /** How many of a thread's questions wait on the person: those with no answer, without the ones put away. */
  waitingIn({ id, unanswered }: WorkThreadSummary): number {
    if (unanswered === 0) return 0;
    const now = this.#now();
    return Math.max(
      0,
      unanswered - this.#away.filter((each) => each.thread === id && each.until > now).length,
    );
  }

  /** When a question of the thread came back last; 0 for none. */
  backAt(thread: WorkThreadId): number {
    const now = this.#now();
    return this.#away.reduce(
      (last, each) =>
        each.thread === thread && each.until <= now ? Math.max(last, each.until) : last,
      0,
    );
  }

  /** Puts a question away until a time; null, or a time that has passed: it waits now. */
  async set(
    thread: WorkThreadId,
    ask: string,
    question: string,
    until: number | null,
  ): Promise<void> {
    const others = this.#away.filter(
      (each) => !(each.thread === thread && each.ask === ask && each.question === question),
    );
    this.#away =
      until === null || until <= this.#now()
        ? others
        : [...others, { thread, ask, question, until }];
    this.#wait();
    this.#changed();
    await this.#write();
  }

  #changed(): void {
    for (const listener of [...this.#listeners]) listener();
  }

  #forget(gone: (each: Away) => boolean): void {
    this.#unread = this.#unread.filter((each) => !gone((each ?? {}) as Away));
    const left = this.#away.filter((each) => !gone(each));
    if (left.length === this.#away.length) return;
    this.#away = left;
    this.#wait();
    this.#write().catch(() => undefined);
  }

  #wait(): void {
    clearTimeout(this.#timer);
    if (this.#onBack === null) return;
    const next = Math.min(
      ...this.#away.map(({ until, told }) => (told === true ? Number.POSITIVE_INFINITY : until)),
    );
    if (next === Number.POSITIVE_INFINITY) return;
    const ms = Math.min(Math.max(0, next - this.#now()), LONGEST_WAIT_MS);
    this.#timer = setTimeout(() => this.#look(), ms);
    this.#timer.unref?.();
  }

  #look(): void {
    const now = this.#now();
    const back = this.#away.filter(({ until, told }) => told !== true && until <= now);
    if (back.length > 0) {
      this.#away = this.#away.map((each) => (back.includes(each) ? { ...each, told: true } : each));
      this.#write().catch(() => undefined);
      this.#changed();
      this.#onBack?.(back);
    }
    this.#wait();
  }

  /** One write after another, each the newest state. */
  #write(): Promise<unknown> {
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(
          join(this.#store.folder, FILE),
          `${JSON.stringify([...this.#away, ...this.#unread])}\n`,
        ),
      );
    return this.#writing;
  }
}
