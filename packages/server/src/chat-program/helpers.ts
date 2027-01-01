/**
 * A chat's helpers (omp's subagents, a pi chat's) as its server and its apps are told of them, for every harness: which work,
 * what each does and what it came to.
 * - Which of them work goes to the server at each start and end, whatever the level (`HelpersEvent`).
 * - The rest goes out at the level the apps chose: none, or starts, ends and progress.
 * - Progress goes out paced (`PROGRESS_EVERY_MS`): omp reports each running subagent every 150 ms.
 */
import { firstLetters, HELPERS_RECENT_MS } from "@omp-app/contracts";
import type { SubagentLifecyclePayload, SubagentProgressPayload } from "@omp-app/contracts/chat";
import {
  HELPER_NAME_MAX,
  HELPERS_MAX,
  type HelpersEvent,
  type SubagentEvent,
  type SubagentSnapshot,
  type SubagentSubscriptionLevel,
} from "@omp-app/contracts/chat-host";
import { REAL_TIMER, type StreamTimer } from "./events";

/** A helper's progress goes out at most this often, the latest of it; a new status goes out at once. */
export const PROGRESS_EVERY_MS = 1_000;

/** A helper's progress held back by the pace: the latest report, and the timer that sends it. */
interface HeldProgress {
  payload: SubagentProgressPayload;
  timer: unknown;
}

/** At the head of a helper's transcript: its kind, by the name the app shows. A chat's file has no such entry. */
export interface HelperHead {
  readonly type: "session_init";
  readonly agent: string;
}
export const isHelperHead = (entry: { readonly type: string }): entry is HelperHead =>
  entry.type === "session_init";
export const kindIn = (transcript: readonly { readonly type: string }[]): string | undefined =>
  transcript.find(isHelperHead)?.agent;

/** What a helper came to. */
export type HelperEnd = "completed" | "failed" | "aborted";

/** A start or an end. The app's form of it leaves room for the words of a later harness. */
export interface HelperNews extends SubagentLifecyclePayload {
  readonly status: "started" | HelperEnd;
}

export class HelperRoster {
  readonly #emit: (event: SubagentEvent) => void;
  readonly #timer: StreamTimer;
  readonly #running = new Map<string, SubagentSnapshot>();
  /** Those that ended in the last day and have not started again, the latest last. */
  readonly #ended = new Map<string, HelpersEvent["ended"][number]>();
  /** When each one's progress last went out, and with which status. */
  readonly #sent = new Map<string, { readonly at: number; readonly status: string }>();
  readonly #held = new Map<string, HeldProgress>();
  #level: SubagentSubscriptionLevel = "off";

  constructor(emit: (event: SubagentEvent) => void, timer: StreamTimer = REAL_TIMER) {
    this.#emit = emit;
    this.#timer = timer;
  }

  get level(): SubagentSubscriptionLevel {
    return this.#level;
  }

  setLevel(level: SubagentSubscriptionLevel): void {
    this.#level = level;
  }

  /** Those that work, in the order they were started. */
  list(): SubagentSnapshot[] {
    return [...this.#running.values()].sort(
      (a, b) => a.index - b.index || a.id.localeCompare(b.id),
    );
  }

  /** The one with this id, while it works. */
  working(id: string): SubagentSnapshot | undefined {
    return this.#running.get(id);
  }

  /** What a server that takes the chat over has to know of its helpers; nothing for a chat that had none. */
  replayHelpers(): void {
    this.#forgetOldEnds();
    if (this.#running.size + this.#ended.size > 0) this.#tellHelpers([...this.#ended.values()]);
  }

  /** Forgets them all, as the chat has gone on to another session. */
  clear(): void {
    const working = this.#running.size > 0;
    this.#running.clear();
    this.#ended.clear();
    for (const held of this.#held.values()) this.#timer.clearTimeout(held.timer);
    this.#held.clear();
    this.#sent.clear();
    if (working) this.#tellHelpers([]);
  }

  /** A helper has started or ended. False for one the roster takes no news of: another of that name, or one it never saw start. */
  lifecycle(payload: HelperNews): boolean {
    const existing = this.#running.get(payload.id);
    if (existing === undefined ? payload.status !== "started" : !sameRun(payload, existing))
      return false;
    if (payload.status === "started") {
      const sessionFile = payload.sessionFile ?? existing?.sessionFile;
      // One that is woken comes without its description.
      const description =
        payload.description ?? existing?.description ?? this.#ended.get(payload.id)?.name;
      const parentToolCallId = payload.parentToolCallId ?? existing?.parentToolCallId;
      this.#running.set(payload.id, {
        id: payload.id,
        index: payload.index,
        agent: payload.agent,
        agentSource: payload.agentSource,
        ...(description !== undefined ? { description } : {}),
        status: "running",
        ...(existing?.task !== undefined ? { task: existing.task } : {}),
        ...(existing?.assignment !== undefined ? { assignment: existing.assignment } : {}),
        ...(sessionFile !== undefined ? { sessionFile } : {}),
        ...(parentToolCallId !== undefined ? { parentToolCallId } : {}),
        lastUpdate: Date.now(),
        ...(existing?.progress !== undefined ? { progress: existing.progress } : {}),
      });
      this.#ended.delete(payload.id);
      if (existing === undefined) this.#tellHelpers([]);
    } else {
      this.#running.delete(payload.id);
      const name = payload.description ?? existing?.description;
      const end = {
        id: payload.id,
        at: Date.now(),
        status: payload.status,
        ...(name === undefined ? {} : { name: firstLetters(name, HELPER_NAME_MAX) }),
      };
      this.#ended.delete(payload.id);
      this.#ended.set(payload.id, end);
      this.#forgetOldEnds();
      this.#tellHelpers([end]);
      // Its last numbers go out before its end.
      this.#flushProgress(payload.id);
      this.#sent.delete(payload.id);
    }
    if (this.#level !== "off") this.#emit({ type: "subagent_lifecycle", payload });
    return true;
  }

  /** What a helper does now. False as with `lifecycle`. */
  progress(payload: SubagentProgressPayload): boolean {
    const { progress } = payload;
    const existing = this.#running.get(progress.id);
    if (existing === undefined || !sameRun(payload, existing)) return false;
    const sessionFile = payload.sessionFile ?? existing.sessionFile;
    const description = progress.description ?? existing.description;
    const parentToolCallId = payload.parentToolCallId ?? existing.parentToolCallId;
    this.#running.set(progress.id, {
      id: progress.id,
      index: payload.index,
      agent: payload.agent,
      agentSource: payload.agentSource,
      ...(description !== undefined ? { description } : {}),
      status: progress.status,
      task: payload.task,
      ...(payload.assignment !== undefined ? { assignment: payload.assignment } : {}),
      ...(sessionFile !== undefined ? { sessionFile } : {}),
      ...(parentToolCallId !== undefined ? { parentToolCallId } : {}),
      lastUpdate: Date.now(),
      progress,
    });
    if (this.#level !== "off") this.#sendProgress(payload);
    return true;
  }

  /** Tells the server which work: `ended` have since the last time, or all of the last day for one that attached. */
  #tellHelpers(ended: HelpersEvent["ended"]): void {
    this.#emit({
      type: "helpers",
      working: [...this.#running.keys()].slice(-HELPERS_MAX),
      ended: ended.slice(-HELPERS_MAX),
    });
  }

  #forgetOldEnds(): void {
    const since = Date.now() - HELPERS_RECENT_MS;
    for (const { id, at } of this.#ended.values()) {
      if (at > since) return;
      this.#ended.delete(id);
    }
  }

  /** Sends a helper's progress now, unless it went out less than `PROGRESS_EVERY_MS` ago with the same status. */
  #sendProgress(payload: SubagentProgressPayload): void {
    const { id, status } = payload.progress;
    const now = this.#timer.now();
    const last = this.#sent.get(id);
    const held = this.#held.get(id);
    if (last === undefined || last.status !== status || now - last.at >= PROGRESS_EVERY_MS) {
      if (held) this.#timer.clearTimeout(held.timer);
      this.#held.delete(id);
      this.#sent.set(id, { at: now, status });
      this.#emit({ type: "subagent_progress", payload });
      return;
    }
    if (held) {
      held.payload = payload;
      return;
    }
    const entry: HeldProgress = { payload, timer: undefined };
    entry.timer = this.#timer.setTimeout(
      () => this.#flushProgress(id),
      PROGRESS_EVERY_MS - (now - last.at),
    );
    this.#held.set(id, entry);
  }

  /** Sends a helper's held progress, if any. */
  #flushProgress(id: string): void {
    const held = this.#held.get(id);
    if (!held) return;
    this.#timer.clearTimeout(held.timer);
    this.#held.delete(id);
    this.#sent.set(id, { at: this.#timer.now(), status: held.payload.progress.status });
    if (this.#level !== "off") this.#emit({ type: "subagent_progress", payload: held.payload });
  }
}

/** Whether a report is of the run the roster has (ids repeat across the calls that start helpers). */
function sameRun(
  payload: Pick<
    SubagentLifecyclePayload | SubagentProgressPayload,
    "parentToolCallId" | "sessionFile"
  >,
  snapshot: SubagentSnapshot,
): boolean {
  if (payload.parentToolCallId !== undefined && snapshot.parentToolCallId !== undefined)
    return payload.parentToolCallId === snapshot.parentToolCallId;
  if (payload.sessionFile !== undefined && snapshot.sessionFile !== undefined)
    return payload.sessionFile === snapshot.sessionFile;
  return true;
}
