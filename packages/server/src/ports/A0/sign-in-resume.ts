import type { ThreadId } from "@omp-app/contracts";
import { type ChatEvent, signedOutOf } from "@omp-app/contracts/chat-host";
import type { Logger } from "../../logging/logger";
import type { ProcessTimer } from "../../process/omp-process";
import { type KeptMarks, type MarksFile, marksFile, PausedChats } from "./chat-marks";
import type { ResumeOutcome } from "./usage-resume";

/** How often it looks for a sign-in while a chat waits for one. */
export const SIGN_IN_LOOK_MS = 5_000;
/** How long after a sign-in the chats go on: the one it was made in does by itself, from the app, and goes first. */
export const SIGN_IN_SETTLE_MS = 10_000;
/** The tries for a chat whose omp does not take the retry (it ended, or does not start) before it is left stopped. */
const MOST_TRIES = 3;

/** A chat whose last turn ended for want of a sign-in: to which provider, and when. */
export interface SignedOutChat {
  readonly provider: string;
  readonly at: number;
  /** Whose sign-in it is, for a chat of another harness than omp (`Harness.id`). */
  readonly harness?: string;
}

export interface SignInResumeDeps extends MarksFile<SignedOutChat> {
  readonly now: () => number;
  readonly timer: ProcessTimer;
  /** When somebody last signed in to the chat's provider, of the sign-ins its harness still has; null while nobody is. */
  readonly signedInAt: (chat: SignedOutChat) => Promise<number | null>;
  /** The provider of the model a chat is on now; null while its omp does not say, or is not there. */
  readonly providerOf: (threadId: ThreadId) => Promise<string | null>;
  /** Runs the chat's failed turn again, as Retry does; `paused`: the reader paused it, by what was last heard of it. */
  readonly resume: (threadId: ThreadId, paused: boolean) => Promise<ResumeOutcome>;
  readonly logger?: Logger;
}

/**
 * The chats a provider's ended sign-in stopped go on by themselves once somebody signed in to it again, from any chat,
 * device or omp's terminal: each had to be opened and told to go on (13 chats on Dec 24). A turn that ends for want of a
 * sign-in marks its chat, on disk; an answer, another failure, another provider's model or the reader stopping the chat
 * takes the mark off. While a chat is marked, its harness (omp's own file) is asked for a sign-in made since.
 */
export class SignInResume {
  readonly #deps: SignInResumeDeps;
  readonly #stopped = new Map<ThreadId, SignedOutChat>();
  readonly #paused = new PausedChats();
  readonly #tries = new Map<ThreadId, number>();
  /** What the last look at a chat found, so that one that has to wait is logged once. */
  readonly #found = new Map<ThreadId, ResumeOutcome>();
  #timer: unknown;
  #saving: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: SignInResumeDeps) {
    this.#deps = deps;
  }

  /** Takes up the chats that were marked before the server started. */
  async restore(): Promise<void> {
    const kept = await this.#deps.load().catch((failure: unknown): KeptMarks<SignedOutChat> => {
      this.#deps.logger?.warn("sign_in_resume.load_failed", { error: String(failure) });
      return { chats: new Map(), paused: new Set() };
    });
    for (const threadId of kept.paused) this.#paused.set(threadId, true);
    for (const [threadId, chat] of kept.chats)
      if (!this.#stopped.has(threadId)) this.#stopped.set(threadId, chat);
    this.#wait();
  }

  /** `harness`: the chat's, unless it is omp's. */
  onEvent(threadId: ThreadId, event: ChatEvent, harness?: string): void {
    if (event.type !== "message_end" || event.message.role !== "assistant") return;
    const { stopReason, errorMessage, provider } = event.message;
    const missing = stopReason === "error" ? signedOutOf(errorMessage ?? "") : null;
    // One of several accounts was signed out: the others go on.
    if (missing === null || missing.account !== undefined || provider === undefined) {
      this.#drop(threadId);
      return;
    }
    this.#stopped.set(threadId, {
      provider,
      at: this.#deps.now(),
      ...(harness === undefined ? {} : { harness }),
    });
    this.#deps.logger?.info("sign_in_resume.stopped", { threadId, provider });
    this.#keep();
    this.#wait();
  }

  /** The reader paused the chat, or let it go on. */
  onPause(threadId: ThreadId, paused: boolean): void {
    if (this.#paused.set(threadId, paused) && this.#stopped.has(threadId)) this.#keep();
  }

  /** The reader stopped the chat, or said not to continue it. */
  cancel(threadId: ThreadId): void {
    this.#drop(threadId);
  }

  move(from: ThreadId, to: ThreadId): void {
    this.#paused.move(from, to);
    const chat = this.#stopped.get(from);
    if (chat === undefined) return;
    this.#stopped.delete(from);
    this.#tries.delete(from);
    this.#stopped.set(to, chat);
    this.#keep();
  }

  /** Whether the chat waits for a sign-in: its omp is kept up until then. */
  isWaiting(threadId: ThreadId): boolean {
    return this.#stopped.has(threadId);
  }

  close(): void {
    this.#closed = true;
    this.#deps.timer.clearTimeout(this.#timer);
  }

  #wait(): void {
    this.#deps.timer.clearTimeout(this.#timer);
    if (this.#closed || this.#stopped.size === 0) return;
    this.#timer = this.#deps.timer.setTimeout(
      () =>
        void this.#look()
          .catch((failure: unknown) =>
            this.#deps.logger?.warn("sign_in_resume.look_failed", { error: String(failure) }),
          )
          .finally(() => this.#wait()),
      SIGN_IN_LOOK_MS,
    );
  }

  async #look(): Promise<void> {
    for (const [threadId, chat] of [...this.#stopped]) {
      const since = await this.#deps.signedInAt(chat);
      if (since === null || since <= chat.at || this.#deps.now() - since < SIGN_IN_SETTLE_MS)
        continue;
      const provider = await this.#deps.providerOf(threadId);
      if (provider !== null && provider !== chat.provider) {
        this.#drop(threadId);
        continue;
      }
      const outcome = await this.#deps
        .resume(threadId, this.#paused.has(threadId))
        .catch((failure: unknown) => {
          this.#deps.logger?.warn("sign_in_resume.failed", { threadId, error: String(failure) });
          return undefined;
        });
      if (this.#closed) return;
      if (outcome !== undefined && this.#found.get(threadId) !== outcome)
        this.#deps.logger?.info("sign_in_resume.fired", { threadId, outcome });
      if (outcome === undefined) this.#found.delete(threadId);
      else this.#found.set(threadId, outcome);
      const tries = (this.#tries.get(threadId) ?? 0) + (outcome === undefined ? 1 : 0);
      this.#tries.set(threadId, tries);
      // Its turn that runs now, a pause or an omp update: looked at again, and an answer takes the mark off.
      if (outcome === "sent" || outcome === "gone" || tries >= MOST_TRIES)
        if (this.#stopped.get(threadId) === chat)
          // Marked anew while the retry was on its way: that failure is newer than the sign-in.
          this.#drop(threadId);
    }
  }

  #drop(threadId: ThreadId): void {
    this.#tries.delete(threadId);
    this.#found.delete(threadId);
    if (this.#stopped.delete(threadId)) this.#keep();
  }

  /** Writes the marks after the writes before it, so the file holds the last ones. */
  #keep(): void {
    const marks = { chats: new Map(this.#stopped), paused: this.#paused.of(this.#stopped.keys()) };
    this.#saving = this.#saving
      .then(() => this.#deps.save(marks))
      .catch((failure: unknown) => {
        this.#deps.logger?.warn("sign_in_resume.save_failed", { error: String(failure) });
      });
  }
}

/** The marks' file: each chat's `{ "provider": "anthropic", "at": <epoch ms> }`, and its `harness` where that is not omp. */
export const signInResumeFile = (path: string): MarksFile<SignedOutChat> =>
  marksFile(path, (kept) => {
    const { provider, at, harness } = (kept ?? {}) as Partial<SignedOutChat>;
    return typeof provider === "string" && typeof at === "number"
      ? { provider, at, ...(typeof harness === "string" ? { harness } : {}) }
      : null;
  });
