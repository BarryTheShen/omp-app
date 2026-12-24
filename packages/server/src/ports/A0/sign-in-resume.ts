import type { ThreadId } from "@omp-app/contracts";
import { type ChatEvent, signedOutOf } from "@omp-app/contracts/chat-host";
import type { Logger } from "../../logging/logger";
import { readKept, writeKept } from "../../modules/A1/fs";
import type { ProcessTimer } from "../../process/omp-process";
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
}

export interface SignInResumeDeps {
  readonly now: () => number;
  readonly timer: ProcessTimer;
  readonly load: () => Promise<ReadonlyMap<ThreadId, SignedOutChat>>;
  readonly save: (chats: ReadonlyMap<ThreadId, SignedOutChat>) => Promise<void>;
  /** When somebody last signed in to a provider, of the sign-ins it still has; null while nobody is. */
  readonly signedInAt: (provider: string) => number | null;
  /** The provider of the model a chat is on now. */
  readonly providerOf: (threadId: ThreadId) => Promise<string | null>;
  /** Runs the chat's failed turn again, as Retry does. */
  readonly resume: (threadId: ThreadId) => Promise<ResumeOutcome>;
  readonly logger?: Logger;
}

/**
 * The chats a provider's ended sign-in stopped go on by themselves once somebody signed in to it again, from any chat,
 * device or omp's terminal: each had to be opened and told to go on (13 chats on Dec 24). A turn that ends for want of a
 * sign-in marks its chat, on disk; an answer, another failure, another provider's model or the reader stopping the chat
 * takes the mark off. While a chat is marked, omp's own file is looked at for a sign-in made since.
 */
export class SignInResume {
  readonly #deps: SignInResumeDeps;
  readonly #stopped = new Map<ThreadId, SignedOutChat>();
  readonly #tries = new Map<ThreadId, number>();
  #timer: unknown;
  #saving: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(deps: SignInResumeDeps) {
    this.#deps = deps;
  }

  /** Takes up the chats that were marked before the server started. */
  async restore(): Promise<void> {
    const kept = await this.#deps.load().catch((failure: unknown) => {
      this.#deps.logger?.warn("sign_in_resume.load_failed", { error: String(failure) });
      return new Map<ThreadId, SignedOutChat>();
    });
    for (const [threadId, chat] of kept)
      if (!this.#stopped.has(threadId)) this.#stopped.set(threadId, chat);
    this.#wait();
  }

  onEvent(threadId: ThreadId, event: ChatEvent): void {
    if (event.type !== "message_end" || event.message.role !== "assistant") return;
    const { stopReason, errorMessage, provider } = event.message;
    const missing = stopReason === "error" ? signedOutOf(errorMessage ?? "") : null;
    // One of several accounts was signed out: the others go on.
    if (missing === null || missing.account !== undefined) {
      this.#drop(threadId);
      return;
    }
    this.#stopped.set(threadId, { provider, at: this.#deps.now() });
    this.#deps.logger?.info("sign_in_resume.stopped", { threadId, provider });
    this.#keep();
    this.#wait();
  }

  /** The reader stopped the chat, or said not to continue it. */
  cancel(threadId: ThreadId): void {
    this.#drop(threadId);
  }

  move(from: ThreadId, to: ThreadId): void {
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
      const since = this.#deps.signedInAt(chat.provider);
      if (since === null || since <= chat.at || this.#deps.now() - since < SIGN_IN_SETTLE_MS)
        continue;
      if ((await this.#deps.providerOf(threadId)) !== chat.provider) {
        this.#drop(threadId);
        continue;
      }
      const outcome = await this.#deps.resume(threadId).catch((failure: unknown) => {
        this.#deps.logger?.warn("sign_in_resume.failed", { threadId, error: String(failure) });
        return undefined;
      });
      if (this.#closed) return;
      if (outcome !== undefined)
        this.#deps.logger?.info("sign_in_resume.fired", { threadId, outcome });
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
    if (this.#stopped.delete(threadId)) this.#keep();
  }

  /** Writes the marks after the writes before it, so the file holds the last ones. */
  #keep(): void {
    const chats = new Map(this.#stopped);
    this.#saving = this.#saving
      .then(() => this.#deps.save(chats))
      .catch((failure: unknown) => {
        this.#deps.logger?.warn("sign_in_resume.save_failed", { error: String(failure) });
      });
  }
}

/** The marks' file: `{ "version": 1, "chats": { "<thread id>": { "provider": "anthropic", "at": <epoch ms> } } }`. */
export function signInResumeFile(path: string): Pick<SignInResumeDeps, "load" | "save"> {
  return {
    load: () =>
      readKept(path, new Map<ThreadId, SignedOutChat>(), (kept) => {
        const saved = kept as { readonly version?: unknown; readonly chats?: unknown };
        const chats = saved.version === 1 && typeof saved.chats === "object" ? saved.chats : null;
        const marks = new Map<ThreadId, SignedOutChat>();
        for (const [threadId, chat] of Object.entries(chats ?? {})) {
          const { provider, at } = (chat ?? {}) as Partial<SignedOutChat>;
          if (typeof provider === "string" && typeof at === "number")
            marks.set(threadId as ThreadId, { provider, at });
        }
        return marks;
      }),
    save: (chats) => writeKept(path, { version: 1, chats: Object.fromEntries(chats) }),
  };
}
