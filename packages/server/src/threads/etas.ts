import { join } from "node:path";
import {
  type ThreadId,
  type WorkThreadEtas,
  type WorkThreadId,
  type WorkThreadSummary,
  withAppNotice,
} from "@omp-app/contracts";
import { z } from "zod";
import { readKeptEntries, writeFileAtomic } from "../modules/A1/fs";
import { WorkThreadRefused, type WorkThreadStore } from "./store";
import { titled } from "./words";

/**
 * When the person will have a thread's work, as its chat promised it: shown on the thread in every app, so nobody has to
 * ask ("progress? ETA?" was 96 of the owner's messages in 34 days). Kept beside the threads, not in their timelines: a
 * new kind of entry makes an app from before refuse the thread.
 */
const FILE = "etas.json";
const MINUTE = 60_000;
/** A later time than promised is shown as moved, unless it is the same but for the rounding. */
const SAME_MS = 10 * MINUTE;
/** How long after a time passed its chat is asked where the thread stands. */
const LATE_MS = 10 * MINUTE;
const FURTHEST_MS = 366 * 24 * 60 * MINUTE;
const UNIT_MS = { m: MINUTE, h: 60 * MINUTE, d: 24 * 60 * MINUTE } as const;
/** The source of the notice that a thread is past its time: the app's report, not the person's words. */
export const ETA_NOTICE_SOURCE = "thread-eta";

export const ETA_FORMS =
  '"+90m", "+2h", "+3d", an ISO time with its zone ("2026-12-24T04:30Z"), or "none"';

const Eta = z.object({
  at: z.number(),
  /** The time first promised, once this one is later. */
  was: z.number().optional(),
  /** Its chat was told that this time passed. */
  told: z.literal(true).optional(),
});
type Eta = z.infer<typeof Eta>;

/** The time an agent wrote (`ETA_FORMS`); null for none. Throws `WorkThreadRefused` for anything else. */
export function readEta(written: string, now: number): number | null {
  const said = written.trim();
  if (said.toLowerCase() === "none") return null;
  const parts = [...said.toLowerCase().matchAll(/(\d+(?:\.\d+)?)\s*([mhd])[a-z]*/g)];
  const isDuration = /^(?:in\s+|\+)?\s*(?:\d+(?:\.\d+)?\s*[mhd][a-z]*[\s,]*(?:and\s+)?)+$/i.test(
    said,
  );
  const at = isDuration
    ? parts.reduce(
        (sum, [, count, unit]) => sum + Number(count) * UNIT_MS[unit as keyof typeof UNIT_MS],
        now,
      )
    : /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/i.test(said)
      ? Date.parse(said.replace(" ", "T"))
      : Number.NaN;
  if (Number.isNaN(at)) throw new WorkThreadRefused(`eta: write ${ETA_FORMS}`);
  if (at <= now)
    throw new WorkThreadRefused(`eta: that time has passed (it is ${new Date(now).toISOString()})`);
  if (at - now > FURTHEST_MS) throw new WorkThreadRefused("eta: at most a year from now");
  return Math.round(at / MINUTE) * MINUTE;
}

/** "2026-12-24T04:30Z, in 1 h 30 min": a time as an agent reads it back. */
export function etaWords(at: number, now: number): string {
  const minutes = Math.max(0, Math.round((at - now) / MINUTE));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const left = [
    days === 0 ? null : `${days} d`,
    hours === 0 ? null : `${hours} h`,
    days > 0 || minutes % 60 === 0 ? null : `${minutes % 60} min`,
  ].filter((part) => part !== null);
  return `${new Date(at).toISOString().slice(0, 16)}Z, in ${left.join(" ") || "a moment"}`;
}

/** Looks each minute for times that passed (`tellLate`); returns what stops it. */
export function startLateThreads(options: {
  readonly etas: ThreadEtas;
  readonly tell: (threadId: ThreadId, text: string) => Promise<unknown>;
  /** Whether a thread is held back until the person says yes to its plan. */
  readonly isHeld: (thread: WorkThreadSummary) => boolean;
  readonly onProblem: (problem: string) => void;
}): () => void {
  const look = (): void => {
    options.etas
      .tellLate(options.tell, options.isHeld)
      .catch((error: unknown) =>
        options.onProblem(error instanceof Error ? error.message : String(error)),
      );
  };
  const timer = setInterval(look, MINUTE);
  return () => clearInterval(timer);
}

export class ThreadEtas {
  readonly #store: WorkThreadStore;
  readonly #now: () => number;
  readonly #etas = new Map<WorkThreadId, Eta>();
  /** Those this version cannot read, or whose thread it cannot: written back as they were. */
  readonly #unread = new Map<string, unknown>();
  readonly #listeners = new Set<() => void>();
  readonly #stop: () => void;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(store: WorkThreadStore, now: () => number) {
    this.#store = store;
    this.#now = now;
    // A closed thread is done or dropped: it has no time to wait for.
    this.#stop = store.subscribe((summary, entry) => {
      if (entry?.type === "state" && summary.state === "closed" && this.#etas.delete(summary.id))
        void this.#changed().catch(() => undefined);
    });
  }

  /** The times kept in the threads' folder; what it cannot read of them stays in the file. */
  static async open(store: WorkThreadStore, now: () => number = Date.now): Promise<ThreadEtas> {
    const etas = new ThreadEtas(store, now);
    const kept = await readKeptEntries(join(store.folder, FILE), "record", Eta);
    for (const [id, eta] of kept?.unread ?? []) etas.#unread.set(id, eta);
    for (const [id, eta] of kept?.read ?? []) {
      const summary = store.read(id as WorkThreadId)?.summary;
      if (summary === undefined) etas.#unread.set(id, eta);
      else if (summary.state !== "closed") etas.#etas.set(summary.id, eta);
    }
    return etas;
  }

  close(): void {
    this.#stop();
    this.#listeners.clear();
  }

  /** Hears each change; returns what stops it. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get(id: WorkThreadId): number | null {
    return this.#etas.get(id)?.at ?? null;
  }

  /** Every open thread's time, for the apps. */
  all(): WorkThreadEtas {
    return Object.fromEntries(
      [...this.#etas].map(([id, { at, was }]) => [id, was === undefined ? { at } : { at, was }]),
    );
  }

  /** Gives a thread its time, or takes it off (null). One later than the first promised keeps that one beside it. */
  async set(id: WorkThreadId, at: number | null): Promise<void> {
    if (at !== null && this.#store.read(id)?.summary.state === "closed")
      throw new WorkThreadRefused(`eta: thread ${id} is closed; reopen it first (thread_state)`);
    const before = this.#etas.get(id);
    if (at === null) {
      if (!this.#etas.delete(id)) return;
    } else {
      const first = before?.was ?? before?.at;
      this.#etas.set(id, first !== undefined && at - first > SAME_MS ? { at, was: first } : { at });
    }
    await this.#changed();
  }

  /**
   * Tells the chat of each open thread whose time passed ten minutes ago that the person was promised it, once a time:
   * it says where the thread stands and gives a new time, or closes it.
   */
  async tellLate(
    tell: (threadId: ThreadId, text: string) => Promise<unknown>,
    isHeld: (thread: WorkThreadSummary) => boolean = () => false,
  ): Promise<void> {
    for (const [id, eta] of [...this.#etas]) {
      if (eta.told === true || this.#now() - eta.at < LATE_MS) continue;
      // It was given a new one, or closed, while the chat of another was told.
      if (this.#etas.get(id) !== eta) continue;
      const summary = this.#store.read(id)?.summary;
      // It is the person it waits for: its chat has nothing to say of it, and hears once it may go on.
      if (summary !== undefined && isHeld(summary)) continue;
      const owner = summary?.owner ?? this.#store.mainChat();
      this.#etas.set(id, { ...eta, told: true });
      await this.#write();
      if (summary === undefined || owner === null) continue;
      await tell(
        owner,
        withAppNotice(
          ETA_NOTICE_SOURCE,
          `Thread ${id} ${titled(summary.title)} was due at ${new Date(eta.at).toISOString().slice(0, 16)}Z, the time you gave, and is still open: the user sees it as late. Say in the thread where it stands and give it a new time (thread_update with eta), or close it if it is done (thread_state).`,
        ),
      );
    }
  }

  async #changed(): Promise<void> {
    for (const listener of this.#listeners) listener();
    await this.#write();
  }

  /** One write after another, each the newest state. */
  #write(): Promise<unknown> {
    this.#writing = this.#writing
      .catch(() => undefined)
      .then(() =>
        writeFileAtomic(
          join(this.#store.folder, FILE),
          `${JSON.stringify(Object.fromEntries([...this.#unread, ...this.#etas]))}\n`,
        ),
      );
    return this.#writing;
  }
}
