/**
 * Summarises a chat that has gone quiet with much in it (`summarise_when_quiet`; persistent agents), shortly before its
 * provider forgets what it has read of it. Until then the summary reads the chat at a tenth of the price; after it, the
 * next message would have the whole chat read anew: half a million tokens for one line of news. The chat's last messages
 * are put back word for word (`last-messages.ts`).
 */
import type { AgentSession } from "@oh-my-pi/pi-coding-agent/session/agent-session";
import { isSessionSettled } from "@oh-my-pi/pi-coding-agent/session/session-settle";
import { withAppNotice } from "@omp-app/contracts/app-notice";
import type { SummariseWhenQuietParams } from "@omp-app/contracts/chat-host";
import { LAST_MESSAGES_TYPE, lastMessages, lastMessagesText } from "./last-messages";
import type { ScheduledTurnProbe } from "./settle";

const LOOK_MS = 60_000;
/** Only what a provider keeps this long is worth it: one that forgets in five minutes would have a chat summarised at each pause. */
const KEPT_LEAST_MS = 30 * 60_000;
/** Of the time the provider keeps it: 54 minutes of an hour. */
const AFTER = 0.9;
/** The summary has to be asked for before it is forgotten. */
const MARGIN_MS = 60_000;
/** One that did not come about is tried once more in the same quiet hour. */
const TRIES = 2;
/** The ways that read the chat as the provider still has it; omp's others make no use of that. */
const METHODS = ["remote", "handoff", "soft"] as const;

export class QuietSummary {
  readonly #session: AgentSession;
  readonly #turnToCome: ScheduledTurnProbe;
  readonly #log: (line: string) => void;
  #above: number | null = null;
  #quietMs: number | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  /** The quiet hour tried, by when it began, and how often. */
  #tried = { since: 0, times: 0 };
  #running = false;

  constructor(session: AgentSession, turnToCome: ScheduledTurnProbe, log: (line: string) => void) {
    this.#session = session;
    this.#turnToCome = turnToCome;
    this.#log = log;
  }

  set({ above, quietMs }: SummariseWhenQuietParams): void {
    this.#above = above;
    this.#quietMs = quietMs;
    this.end();
    if (above === null) return;
    this.#timer = setInterval(() => void this.#look(), Math.min(LOOK_MS, quietMs ?? LOOK_MS));
    this.#timer.unref?.();
  }

  end(): void {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  /** A message came: a summary under way ends for it, as typing ends one in omp's terminal. */
  giveWay(): void {
    if (this.#running) this.#session.abortCompaction("A message came.");
  }

  /** Since when it has been quiet, once it is time for the summary; null: it is not, or no more. */
  #dueSince(): number | null {
    const now = Date.now();
    if (this.#quietMs !== undefined) {
      const since = this.#session.messages.findLast(
        (message) => message.role !== "custom" || message.customType !== LAST_MESSAGES_TYPE,
      )?.timestamp;
      return since !== undefined && now - since >= this.#quietMs ? since : null;
    }
    const read = this.#session.promptCacheEntry;
    if (read === undefined || read.ttlMs < KEPT_LEAST_MS) return null;
    const quiet = now - read.touchedAt;
    return quiet >= read.ttlMs * AFTER && quiet < read.ttlMs - MARGIN_MS ? read.touchedAt : null;
  }

  async #look(): Promise<void> {
    const session = this.#session;
    if (this.#running || this.#above === null) return;
    if (session.isCompacting || !isSessionSettled(session, this.#turnToCome)) return;
    const since = this.#dueSince();
    if (since === null || (session.getContextUsage()?.tokens ?? 0) <= this.#above) return;
    if (this.#tried.since !== since) this.#tried = { since, times: 0 };
    if (this.#tried.times >= TRIES) return;
    this.#tried.times += 1;
    this.#running = true;
    try {
      const before = session.sessionManager.getLatestCompaction()?.id;
      // It does nothing while a command, a helper or another chat's answer can still wake the chat.
      await session.runIdleCompaction({ methods: [...METHODS], trigger: "idle-timer" });
      const summary = session.sessionManager.getLatestCompaction();
      if (summary === null || summary.id === before) return;
      this.#tried.times = TRIES;
      await this.#putBack(summary.firstKeptEntryId);
    } catch (error) {
      this.#log(`quiet summary failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.#running = false;
    }
  }

  /** Puts the last messages that the summary took in after it; the person has them above it already. */
  async #putBack(keptFrom: string): Promise<void> {
    const session = this.#session;
    const messages = lastMessages(session.sessionManager.getBranchView(), keptFrom);
    if (messages.length === 0) return;
    await session.sendCustomMessage(
      {
        customType: LAST_MESSAGES_TYPE,
        content: withAppNotice("summary", lastMessagesText(messages)),
        display: false,
        details: { messages },
        attribution: "agent",
      },
      session.isStreaming ? { deliverAs: "aside" } : undefined,
    );
  }
}
