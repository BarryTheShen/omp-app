import type { ThreadId } from "@omp-app/contracts";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import type { Logger } from "../../logging/logger";
import type { ProcessTimer } from "../../process/omp-process";
import { type KeptMarks, type MarksFile, marksFile, PausedChats } from "./chat-marks";

/**
 * How long after omp's own retry was due the app retries once itself. omp's continue goes first; the app's is the
 * backstop for the one omp drops (#2781: its wait woke on time and skipped its own continue).
 */
export const RESUME_GRACE_MS = 60_000;
/** The app's retries in a row for one chat before it leaves the chat stopped: an error that outlives every reset. */
export const RESUME_MOST_IN_ROW = 3;
/** A resume due while the server was down runs this long after the server is back, once the chats' hosts reconnected. */
export const RESUME_AFTER_START_MS = 30_000;
/**
 * A chat whose turn is running when its retry comes due (omp's own retry, or a message sent) is looked at again this
 * long after; that turn ending well drops the retry, so only a turn that fails again leaves it to run.
 */
export const RESUME_RECHECK_MS = 60_000;

/**
 * What the app's retry found: sent, or why it sent nothing (`held`: an omp update or a usage rule holds the app's continues;
 * `newer`: only a newer version of the app can run the chat, `NewerChat`).
 */
export type ResumeOutcome = "sent" | "busy" | "paused" | "gone" | "held" | "newer";

/** A chat's retry: when (epoch ms), and the chat's folder, which nothing says while the chat has no omp. */
export interface DueRetry {
  readonly at: number;
  readonly folder: string | null;
}

export interface UsageResumeDeps extends MarksFile<DueRetry> {
  readonly now: () => number;
  readonly timer: ProcessTimer;
  readonly folderOf: (threadId: ThreadId) => string | undefined;
  /** Runs the chat's failed turn again, as Retry does; `paused`: the reader paused it, by what was last heard of it. */
  readonly resume: (threadId: ThreadId, paused: boolean) => Promise<ResumeOutcome>;
  readonly logger?: Logger;
}

/** omp's own note of the provider's wait, at the end of a failed turn's error: `retry-after-ms=9385000`. */
const RETRY_AFTER = /\bretry-after-ms=(\d+)\b/;

/** Hears a chat's retry being set (its time, epoch ms) or dropped (`null`), with the chat's folder when it is known. */
export type UsageResumeListener = (
  threadId: ThreadId,
  continuesAt: number | null,
  folder: string | null,
) => void;

/** `looking`: it came due, and what comes of it is not known yet. */
type Due = DueRetry & { readonly handle: unknown; looking?: true };

/**
 * The app's own retry after a usage or rate limit (#2781). Each time omp waits out a limit (`auto_retry_start`), or a
 * turn ends refused with the provider's wait in its error, the app keeps "retry this chat at the end of the wait, plus
 * `RESUME_GRACE_MS`", on disk, whatever the wait: omp can skip its own continue after a short one too. A later refusal
 * moves it later, never earlier, so a short wait does not cut a long one. Only an answer drops it (an assistant message
 * that ends without an error: omp's own retry worked, or another turn did), or the reader stopping the chat or saying not
 * to continue it; a run starting is no answer, as the turn a job's result or a message starts can be refused too (#2781:
 * a job's result started a turn, the limit refused it, and nothing was left to continue the chat). When it comes due, a
 * chat with no turn running and not paused is retried once, as its Retry button does; one whose turn is running is looked
 * at again `RESUME_RECHECK_MS` later. An idle chat with a retry due is not stopped (`isWaiting`).
 */
export class UsageResume {
  readonly #deps: UsageResumeDeps;
  readonly #due = new Map<ThreadId, Due>();
  readonly #paused = new PausedChats();
  /** What the last look at a chat that has to wait found: one held for hours is looked at every minute, and logged once. */
  readonly #found = new Map<ThreadId, ResumeOutcome>();
  /** The app's retries since each chat's last turn that ended without an error. */
  readonly #inRow = new Map<ThreadId, number>();
  readonly #listeners = new Set<UsageResumeListener>();
  #saving: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: UsageResumeDeps) {
    this.#deps = deps;
  }

  /** Takes up the schedule kept before the server started; a retry already due runs `RESUME_AFTER_START_MS` from now. */
  async restore(): Promise<void> {
    const kept = await this.#deps.load().catch((failure: unknown): KeptMarks<DueRetry> => {
      this.#deps.logger?.warn("usage_resume.load_failed", { error: String(failure) });
      return { chats: new Map(), paused: new Set() };
    });
    for (const threadId of kept.paused) this.#paused.set(threadId, true);
    const earliest = this.#deps.now() + RESUME_AFTER_START_MS;
    for (const [threadId, { at, folder }] of kept.chats)
      this.#schedule(threadId, Math.max(at, earliest), { folder });
  }

  /** Follows a chat's events: what omp waits for, each turn refused with the provider's wait, and each answer. */
  onEvent(threadId: ThreadId, event: ChatEvent): void {
    if (event.type === "auto_retry_start") {
      this.#later(threadId, this.#deps.now() + event.delayMs + RESUME_GRACE_MS);
    } else if (event.type === "message_end" && event.message.role === "assistant") {
      const message = event.message;
      if (message.stopReason !== "error") {
        this.#inRow.delete(threadId);
        this.#drop(threadId, "answered");
        return;
      }
      const waitMs = Number(RETRY_AFTER.exec(message.errorMessage ?? "")?.[1] ?? Number.NaN);
      if (Number.isFinite(waitMs)) {
        this.#later(threadId, this.#deps.now() + waitMs + RESUME_GRACE_MS);
      }
    }
  }

  /** The reader paused the chat, or let it go on. */
  onPause(threadId: ThreadId, paused: boolean): void {
    if (this.#paused.set(threadId, paused) && this.#due.has(threadId)) this.#keep();
  }

  /** The reader stopped the chat, or said not to continue it: no retry of the app's either. */
  cancel(threadId: ThreadId): void {
    this.#drop(threadId, "cancelled");
  }

  /** The chat goes on under another id: its retry and its count of them go with it. */
  move(from: ThreadId, to: ThreadId): void {
    const tries = this.#inRow.get(from);
    this.#inRow.delete(from);
    if (tries !== undefined) this.#inRow.set(to, tries);
    this.#paused.move(from, to);
    const due = this.#due.get(from);
    if (due === undefined || due.looking) return;
    this.#deps.timer.clearTimeout(due.handle);
    this.#due.delete(from);
    this.#notify(from, null, due.folder);
    this.#schedule(to, due.at, { folder: due.folder });
    this.#keep();
  }

  /** Whether the chat has a retry due: its omp is kept up until then. */
  isWaiting(threadId: ThreadId): boolean {
    return this.#due.has(threadId);
  }

  /** Every chat with a retry due. */
  due(): ReadonlyMap<ThreadId, DueRetry> {
    return new Map([...this.#due].map(([id, { at, folder }]) => [id, { at, folder }] as const));
  }

  /** Calls `listener` each time a chat's retry is set or dropped; the returned function stops it. */
  onChange(listener: UsageResumeListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Stops every timer; the kept schedule stays for the next start. */
  close(): void {
    this.#closed = true;
    for (const { handle } of this.#due.values()) this.#deps.timer.clearTimeout(handle);
    this.#due.clear();
  }

  /** Sets the chat's retry; false once the chat had its tries, and it is left as it is. `known`: the log has said it. */
  #schedule(
    threadId: ThreadId,
    when: number,
    { folder, known = false }: { readonly folder: string | null; readonly known?: boolean },
  ): boolean {
    if (this.#closed) return false;
    const tries = this.#inRow.get(threadId) ?? 0;
    if (tries >= RESUME_MOST_IN_ROW) {
      this.#deps.logger?.warn("usage_resume.gave_up", { threadId, tries });
      return false;
    }
    const at = Math.round(when);
    const before = this.#due.get(threadId);
    if (before !== undefined) this.#deps.timer.clearTimeout(before.handle);
    const handle = this.#deps.timer.setTimeout(
      () => void this.#fire(threadId),
      Math.max(0, at - this.#deps.now()),
    );
    this.#due.set(threadId, { at, folder, handle });
    if (!known)
      this.#deps.logger?.info("usage_resume.scheduled", {
        threadId,
        at: new Date(at).toISOString(),
      });
    this.#notify(threadId, at, folder);
    return true;
  }

  /** Keeps the chat's retry at `when`, or at the time kept already when that is later. */
  #later(threadId: ThreadId, when: number): void {
    const kept = this.#due.get(threadId);
    if (kept !== undefined && kept.at >= Math.round(when)) return;
    const folder = this.#deps.folderOf(threadId) ?? kept?.folder ?? null;
    if (this.#schedule(threadId, when, { folder })) this.#keep();
  }

  #drop(threadId: ThreadId, reason: "answered" | "cancelled"): void {
    const due = this.#due.get(threadId);
    if (due === undefined) return;
    this.#deps.timer.clearTimeout(due.handle);
    this.#due.delete(threadId);
    this.#found.delete(threadId);
    this.#deps.logger?.info("usage_resume.dropped", { threadId, reason });
    this.#keep();
    this.#notify(threadId, null, due.folder);
  }

  async #fire(threadId: ThreadId): Promise<void> {
    const due = this.#due.get(threadId);
    if (this.#closed || due === undefined) return;
    // It stays due until it is known what came of it: a server that stops meanwhile finds it again, and a chat that is
    // stopped meanwhile takes it away.
    due.looking = true;
    const tries = this.#inRow.get(threadId) ?? 0;
    this.#inRow.set(threadId, tries + 1);
    const outcome = await this.#deps
      .resume(threadId, this.#paused.has(threadId))
      .catch((failure: unknown) => {
        this.#deps.logger?.warn("usage_resume.failed", { threadId, error: String(failure) });
        return undefined;
      });
    const known = outcome !== undefined && this.#found.get(threadId) === outcome;
    if (outcome !== undefined && !known)
      this.#deps.logger?.info("usage_resume.fired", { threadId, outcome });
    if (this.#closed) return;
    // Only a retry sent, or one that failed, is a try of the three in a row.
    if (outcome !== "sent" && outcome !== undefined) this.#inRow.set(threadId, tries);
    this.#found.delete(threadId);
    // Stopped, answered, or refused anew: that holds.
    if (this.#due.get(threadId) !== due) return;
    // Kept as it is, on disk too, for a server that can run it: this one does not look again.
    if (outcome === "newer") return;
    // A turn runs now, or an omp update or a usage rule holds the app's continues: look again; a turn ending well drops
    // the retry (#2781, 2026-11-01 19:31: dropped as busy, lost). One that failed (the chat's omp ended, or did not start)
    // too: nothing else continues that chat (2026-12-23 06:01: it stayed stopped).
    const again = outcome === undefined || outcome === "busy" || outcome === "held";
    if (
      again &&
      this.#schedule(threadId, this.#deps.now() + RESUME_RECHECK_MS, { ...due, known })
    ) {
      if (outcome !== undefined) this.#found.set(threadId, outcome);
    } else {
      this.#due.delete(threadId);
      this.#notify(threadId, null, due.folder);
    }
    this.#keep();
  }

  #notify(threadId: ThreadId, continuesAt: number | null, folder: string | null): void {
    for (const listener of [...this.#listeners]) listener(threadId, continuesAt, folder);
  }

  /** Writes the schedule after the writes before it, so the file holds the last one. */
  #keep(): void {
    const marks = { chats: this.due(), paused: this.#paused.of(this.#due.keys()) };
    this.#saving = this.#saving
      .then(() => this.#deps.save(marks))
      .catch((failure: unknown) => {
        this.#deps.logger?.warn("usage_resume.save_failed", { error: String(failure) });
      });
  }
}

/** The schedule's file: each chat's `{ "at": <epoch ms>, "folder": "<path>" }`; the time alone until the end of 2026. */
export const usageResumeFile = (path: string): MarksFile<DueRetry> =>
  marksFile(path, (kept) => {
    const { at, folder } = (typeof kept === "number" ? { at: kept } : (kept ?? {})) as {
      readonly at?: unknown;
      readonly folder?: unknown;
    };
    if (typeof at !== "number" || !Number.isFinite(at)) return null;
    return { at, folder: typeof folder === "string" ? folder : null };
  });
