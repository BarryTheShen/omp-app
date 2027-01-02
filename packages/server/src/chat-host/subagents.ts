/**
 * The session's subagents (SDK plan H5.2f), on omp's own channels and registries, as omp's RPC subagent registry does it
 * (18.12.6 `modes/rpc/rpc-subagents.ts`; cancel and steer: `rpc-mode.ts:783-862`).
 * - The roster keeps the running subagents from omp's lifecycle and progress channels, and remembers the transcripts
 *   of finished ones, so the app can still read them.
 * - Events go out at the subscription level the app chose: none, lifecycle and progress, or also each subagent's own
 *   session events.
 * - Only a running subagent of this session can be killed or steered.
 * - Which of them work goes to the server at each start and end, whatever the level (`HelpersEvent`).
 * - Progress goes out light and paced (`lightProgress`, `PROGRESS_EVERY_MS`): omp reports each running subagent every
 *   150 ms with its whole brief and its recent calls' whole arguments, which sent a phone 84 MB in five minutes.
 */
import * as fs from "node:fs/promises";
import { AgentLifecycleManager } from "@oh-my-pi/pi-coding-agent/registry/agent-lifecycle";
import { type AgentRef, AgentRegistry } from "@oh-my-pi/pi-coding-agent/registry/agent-registry";
import {
  ensurePersistedRoster,
  isSessionTreeRef,
} from "@oh-my-pi/pi-coding-agent/registry/persisted-agents";
import type { AgentSessionHandle } from "@oh-my-pi/pi-coding-agent/session/agent-session-handle";
import { USER_INTERRUPT_LABEL } from "@oh-my-pi/pi-coding-agent/session/messages";
import type {
  FileEntry,
  SessionMessageEntry,
} from "@oh-my-pi/pi-coding-agent/session/session-entries";
import { parseSessionEntries } from "@oh-my-pi/pi-coding-agent/session/session-loader";
import {
  type SubagentEventPayload,
  type SubagentLifecyclePayload,
  type SubagentProgressPayload,
  TASK_SUBAGENT_EVENT_CHANNEL,
  TASK_SUBAGENT_LIFECYCLE_CHANNEL,
  TASK_SUBAGENT_PROGRESS_CHANNEL,
} from "@oh-my-pi/pi-coding-agent/task/types";
import type { EventBus } from "@oh-my-pi/pi-coding-agent/utils/event-bus";
import { isEnoent } from "@oh-my-pi/pi-utils";
import { asSentence, firstLetters, HELPERS_RECENT_MS } from "@omp-app/contracts";
import {
  HELPER_NAME_MAX,
  HELPERS_MAX,
  type HelpersEvent,
  type SubagentEvent,
  type SubagentMessagesParams,
  type SubagentSnapshot,
  type SubagentSubscriptionLevel,
  type SubagentTranscript,
} from "@omp-app/contracts/chat-host";
import { REAL_TIMER, type StreamTimer } from "../chat-program/events";

/** How many finished subagents' transcripts stay readable, as in omp. */
const REMEMBERED_TRANSCRIPTS = 256;

/** A subagent's progress goes out at most this often, the latest of it; a new status goes out at once. */
export const PROGRESS_EVERY_MS = 1_000;
/** How much of a brief, a tool call's arguments or an output line a report carries: the views show one line of each. */
export const PROGRESS_TEXT_CHARS = 200;

const cut = (text: string): string =>
  text.length > PROGRESS_TEXT_CHARS ? `${firstLetters(text, PROGRESS_TEXT_CHARS)}…` : text;

type Progress = SubagentProgressPayload["progress"];

/** What omp counts of a subagent's run. It begins anew as a finished one is woken. */
type Counts = Pick<Progress, "toolCount" | "requests" | "tokens" | "cost" | "durationMs">;
const NOTHING: Counts = { toolCount: 0, requests: 0, tokens: 0, cost: 0, durationMs: 0 };
const sum = (a: Counts, b: Counts): Counts => ({
  toolCount: a.toolCount + b.toolCount,
  requests: a.requests + b.requests,
  tokens: a.tokens + b.tokens,
  cost: a.cost + b.cost,
  durationMs: a.durationMs + b.durationMs,
});

/**
 * A subagent's progress as viewers get it. The views read its numbers (tokens, cost, context, tools, time, model), the
 * call it runs with its intent and start, and its last intent; the brief and each call's arguments are a line there at
 * most, and the transcript holds them whole. omp's report carries the brief twice and every recent call's arguments
 * whole, 30 KB a report for a long brief: this keeps a line of each and leaves out the command tapes and the data
 * extracted from tools, which no view reads.
 */
export function lightProgress(payload: SubagentProgressPayload): SubagentProgressPayload {
  const {
    currentToolCommands: _commands,
    extractedToolData: _extracted,
    ...progress
  } = payload.progress;
  const light: Progress = {
    ...progress,
    task: cut(progress.task),
    ...(progress.assignment === undefined ? {} : { assignment: cut(progress.assignment) }),
    ...(progress.currentToolArgs === undefined
      ? {}
      : { currentToolArgs: cut(progress.currentToolArgs) }),
    recentTools: progress.recentTools.map(({ commands: _tape, ...tool }) => ({
      ...tool,
      args: cut(tool.args),
    })),
    recentOutput: progress.recentOutput.map(cut),
    ...(progress.streaming?.kind === "call" && progress.streaming.args !== undefined
      ? { streaming: { ...progress.streaming, args: cut(progress.streaming.args) } }
      : {}),
  };
  return {
    ...payload,
    task: cut(payload.task),
    ...(payload.assignment === undefined ? {} : { assignment: cut(payload.assignment) }),
    progress: light,
  };
}

/** A subagent's progress held back by the pace: the latest report, and the timer that sends it. */
interface HeldProgress {
  payload: SubagentProgressPayload;
  timer: unknown;
}

/** Keeps `value` as the newest entry of a set capped at `limit`. */
function rememberNewest(set: Set<string>, value: string, limit: number): void {
  set.delete(value);
  set.add(value);
  while (set.size > limit) {
    const oldest = set.keys().next();
    if (oldest.done) break;
    set.delete(oldest.value);
  }
}

/** Whether a report belongs to the same subagent run as the snapshot (ids repeat across parent tool calls). */
function sameRun(
  payload: Pick<
    SubagentLifecyclePayload | SubagentProgressPayload,
    "parentToolCallId" | "sessionFile"
  >,
  snapshot: SubagentSnapshot,
): boolean {
  if (payload.parentToolCallId !== undefined && snapshot.parentToolCallId !== undefined) {
    return payload.parentToolCallId === snapshot.parentToolCallId;
  }
  if (payload.sessionFile !== undefined && snapshot.sessionFile !== undefined) {
    return payload.sessionFile === snapshot.sessionFile;
  }
  return true;
}

/** Whole lines of a transcript from `fromByte` (`readRpcSubagentTranscript`); a missing file reads as empty. */
export async function readSubagentTranscript(
  sessionFile: string,
  fromByte = 0,
): Promise<SubagentTranscript> {
  let start = Number.isFinite(fromByte) ? Math.max(0, Math.trunc(fromByte)) : 0;
  let size: number;
  try {
    ({ size } = await fs.stat(sessionFile));
  } catch (error) {
    if (!isEnoent(error)) throw error;
    return {
      sessionFile,
      fromByte: start,
      nextByte: start,
      reset: false,
      entries: [],
      messages: [],
    };
  }
  // A file shorter than the offset was replaced: read it from the start.
  let reset = false;
  if (start > size) {
    start = 0;
    reset = true;
  }
  const text = start >= size ? "" : await Bun.file(sessionFile).slice(start).text();
  // A line still being written is left for the next read.
  const complete = text.slice(0, text.lastIndexOf("\n") + 1);
  const entries: FileEntry[] = complete.length > 0 ? parseSessionEntries(complete) : [];
  return {
    sessionFile,
    fromByte: start,
    nextByte: start + Buffer.byteLength(complete, "utf8"),
    reset,
    entries,
    messages: entries
      .filter((entry): entry is SessionMessageEntry => entry.type === "message")
      .map((entry) => entry.message),
  };
}

export class SubagentRoster {
  readonly #emit: (event: SubagentEvent) => void;
  #bus: EventBus | undefined;
  readonly #running = new Map<string, SubagentSnapshot>();
  /** Transcript files by subagent id, finished ones included, newest last. */
  readonly #transcripts = new Map<string, string>();
  /** What each came to by its last report, and by the end of its run before this one: the views show all of it. */
  readonly #counts = new Map<string, { readonly before: Counts; readonly all: Counts }>();
  /** Subagents of an earlier session: their late reports are dropped. */
  readonly #stale = new Set<string>();
  readonly #unsubscribe: (() => void)[];
  #unsubscribeEvents: (() => void) | undefined;
  #level: SubagentSubscriptionLevel = "off";
  readonly #timer: StreamTimer;
  /** When each subagent's progress last went out, and with which status. */
  readonly #sent = new Map<string, { readonly at: number; readonly status: string }>();
  readonly #held = new Map<string, HeldProgress>();
  /** Those that ended in the last day and have not started again, the latest last. */
  readonly #ended = new Map<string, HelpersEvent["ended"][number]>();

  constructor(
    bus: EventBus,
    emit: (event: SubagentEvent) => void,
    timer: StreamTimer = REAL_TIMER,
  ) {
    this.#bus = bus;
    this.#emit = emit;
    this.#timer = timer;
    this.#unsubscribe = [
      bus.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, (data) =>
        this.#lifecycle(data as SubagentLifecyclePayload),
      ),
      bus.on(TASK_SUBAGENT_PROGRESS_CHANNEL, (data) =>
        this.#progress(data as SubagentProgressPayload),
      ),
      // Every subagent reply's cost, whatever the level: the chat's part of its provider's window counts it.
      bus.on(TASK_SUBAGENT_EVENT_CHANNEL, (data) => this.#spend(data as SubagentEventPayload)),
    ];
  }

  get level(): SubagentSubscriptionLevel {
    return this.#level;
  }

  setLevel(level: SubagentSubscriptionLevel): void {
    if (level === "events" && !this.#unsubscribeEvents && this.#bus) {
      this.#unsubscribeEvents = this.#bus.on(TASK_SUBAGENT_EVENT_CHANNEL, (data) =>
        this.#event(data as SubagentEventPayload),
      );
    } else if (level !== "events" && this.#unsubscribeEvents) {
      this.#unsubscribeEvents();
      this.#unsubscribeEvents = undefined;
    }
    this.#level = level;
  }

  /** The running subagents, in the order they were started. */
  list(): SubagentSnapshot[] {
    return [...this.#running.values()].sort(
      (a, b) => a.index - b.index || a.id.localeCompare(b.id),
    );
  }

  /** Tells the server which work: `ended` have since the last time, or all of the last day for one that attached. */
  #tellHelpers(ended: HelpersEvent["ended"]): void {
    this.#emit({
      type: "helpers",
      working: [...this.#running.keys()].slice(-HELPERS_MAX),
      ended: ended.slice(-HELPERS_MAX),
    });
  }

  /** What a server that takes the chat over has to know of its subagents; nothing for a chat that had none. */
  replayHelpers(): void {
    this.#forgetOldEnds();
    if (this.#running.size + this.#ended.size > 0) this.#tellHelpers([...this.#ended.values()]);
  }

  #forgetOldEnds(): void {
    const since = Date.now() - HELPERS_RECENT_MS;
    for (const { id, at } of this.#ended.values()) {
      if (at > since) return;
      this.#ended.delete(id);
    }
  }

  /** Forgets the session's subagents after a session change; their late reports are dropped. */
  clear(): void {
    const working = this.#running.size > 0;
    for (const id of [...this.#running.keys(), ...this.#transcripts.keys()]) {
      rememberNewest(this.#stale, id, REMEMBERED_TRANSCRIPTS);
    }
    this.#running.clear();
    this.#transcripts.clear();
    this.#counts.clear();
    this.#ended.clear();
    this.#dropHeld();
    if (working) this.#tellHelpers([]);
  }

  dispose(): void {
    this.#unsubscribeEvents?.();
    this.#unsubscribeEvents = undefined;
    for (const unsubscribe of this.#unsubscribe) unsubscribe();
    this.#bus = undefined;
    this.#running.clear();
    this.#transcripts.clear();
    this.#counts.clear();
    this.#stale.clear();
    this.#dropHeld();
  }

  #dropHeld(): void {
    for (const held of this.#held.values()) this.#timer.clearTimeout(held.timer);
    this.#held.clear();
    this.#sent.clear();
  }

  /** Sends a subagent's progress now, unless it went out less than `PROGRESS_EVERY_MS` ago with the same status. */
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

  /** Sends a subagent's held progress, if any. */
  #flushProgress(id: string): void {
    const held = this.#held.get(id);
    if (!held) return;
    this.#timer.clearTimeout(held.timer);
    this.#held.delete(id);
    this.#sent.set(id, { at: this.#timer.now(), status: held.payload.progress.status });
    if (this.#level !== "off") this.#emit({ type: "subagent_progress", payload: held.payload });
  }

  /** The transcript a read may open: one of this session's subagents', never any other file. */
  transcriptFile(selector: SubagentMessagesParams): string {
    if (selector.subagentId) {
      const file =
        this.#running.get(selector.subagentId)?.sessionFile ??
        this.#transcripts.get(selector.subagentId);
      if (!file)
        throw new Error(`Could not find the subagent or its session file. ${selector.subagentId}`);
      return file;
    }
    if (selector.sessionFile) {
      const known =
        [...this.#running.values()].some(
          (snapshot) => snapshot.sessionFile === selector.sessionFile,
        ) || [...this.#transcripts.values()].includes(selector.sessionFile);
      if (known) return selector.sessionFile;
      throw new Error("Unknown subagent session file");
    }
    throw new Error("get_subagent_messages requires subagentId or sessionFile");
  }

  #rememberTranscript(id: string, sessionFile: string | undefined): void {
    if (!sessionFile) return;
    this.#transcripts.delete(id);
    this.#transcripts.set(id, sessionFile);
    while (this.#transcripts.size > REMEMBERED_TRANSCRIPTS) {
      const oldest = this.#transcripts.keys().next();
      if (oldest.done) break;
      this.#transcripts.delete(oldest.value);
      this.#counts.delete(oldest.value);
    }
  }

  #lifecycle(payload: SubagentLifecyclePayload): void {
    const existing = this.#running.get(payload.id);
    if (existing && !sameRun(payload, existing)) return;
    if (!existing && payload.status !== "started") return;
    if (payload.status === "started") this.#stale.delete(payload.id);
    const sessionFile = payload.sessionFile ?? existing?.sessionFile;
    const counts = this.#counts.get(payload.id);
    if (existing === undefined && counts !== undefined) {
      // Another task's subagent of the same name has a transcript of its own.
      if (sessionFile === this.#transcripts.get(payload.id))
        this.#counts.set(payload.id, { before: counts.all, all: counts.all });
      else this.#counts.delete(payload.id);
    }
    this.#rememberTranscript(payload.id, sessionFile);
    if (payload.status === "started") {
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
  }

  #progress(report: SubagentProgressPayload): void {
    const { id } = report.progress;
    if (this.#stale.has(id)) return;
    const existing = this.#running.get(id);
    if (!existing || !sameRun(report, existing)) return;
    const light = lightProgress(report);
    const before = this.#counts.get(id)?.before ?? NOTHING;
    const all = sum(before, light.progress);
    this.#counts.set(id, { before, all });
    const progress = { ...light.progress, ...all };
    const payload = { ...light, progress };
    const sessionFile = payload.sessionFile ?? existing.sessionFile;
    this.#rememberTranscript(progress.id, sessionFile);
    const description = progress.description ?? existing.description;
    const parentToolCallId = payload.parentToolCallId ?? existing.parentToolCallId;
    this.#running.set(progress.id, {
      id: progress.id,
      index: payload.index,
      agent: payload.agent,
      agentSource: payload.agentSource,
      ...(description !== undefined ? { description } : {}),
      status: progress.status,
      ...(payload.task !== undefined ? { task: payload.task } : {}),
      ...(payload.assignment !== undefined ? { assignment: payload.assignment } : {}),
      ...(sessionFile !== undefined ? { sessionFile } : {}),
      ...(parentToolCallId !== undefined ? { parentToolCallId } : {}),
      lastUpdate: Date.now(),
      progress,
    });
    if (this.#level !== "off") this.#sendProgress(payload);
  }

  #event(payload: SubagentEventPayload): void {
    if (this.#stale.has(payload.id) || this.#level !== "events") return;
    this.#emit({ type: "subagent_event", payload });
  }

  #spend(payload: SubagentEventPayload): void {
    const { event } = payload;
    if (this.#stale.has(payload.id) || event.type !== "message_end") return;
    const message = event.message as {
      readonly role?: unknown;
      readonly provider?: unknown;
      readonly usage?: {
        readonly cost?: { readonly total?: unknown };
        readonly totalTokens?: unknown;
      };
    };
    if (message.role !== "assistant" || typeof message.provider !== "string") return;
    const total = message.usage?.cost?.total;
    const counted = message.usage?.totalTokens;
    const cost = typeof total === "number" && Number.isFinite(total) ? Math.max(0, total) : 0;
    const tokens =
      typeof counted === "number" && Number.isFinite(counted)
        ? Math.max(0, Math.round(counted))
        : 0;
    if (cost === 0 && tokens === 0) return;
    this.#emit({ type: "subagent_spend", provider: message.provider, cost, tokens });
  }
}

/** A running subagent of this session, with its live session (`resolveOwnedLiveSubagent`). */
interface OwnedSubagent {
  readonly ref: AgentRef;
  readonly session: AgentSessionHandle;
}

/**
 * The roster's subagent with this id, if it still runs. Ids repeat across sessions in omp's process-wide registry, so
 * the registry's entry must carry the transcript this roster recorded; and it must still run, since it goes idle once
 * the parent accepts its result.
 */
function ownedRunning(roster: SubagentRoster, id: string): OwnedSubagent | undefined {
  const snapshot = roster.list().find((candidate) => candidate.id === id);
  if ((snapshot?.status !== "running" && snapshot?.status !== "pending") || !snapshot.sessionFile)
    return undefined;
  const ref = AgentRegistry.global().get(id);
  if (
    ref?.kind !== "sub" ||
    ref.status !== "running" ||
    !ref.session ||
    ref.sessionFile !== snapshot.sessionFile
  ) {
    return undefined;
  }
  return { ref, session: ref.session };
}

/**
 * omp's hard kill of a running subagent: the aborted tombstone first, so its result is never accepted, and the abort
 * of its session. False for one that is not running, so killing a vanished subagent is not an error.
 */
export async function cancelSubagent(roster: SubagentRoster, id: string): Promise<boolean> {
  const owned = ownedRunning(roster, id);
  if (!owned) return false;
  const [released, aborted] = await Promise.allSettled([
    AgentLifecycleManager.global().release(id, owned.ref, { tombstone: true }),
    owned.session.abort({ reason: USER_INTERRUPT_LABEL }),
  ]);
  if (released.status === "rejected") throw released.reason;
  if (aborted.status === "rejected") throw aborted.reason;
  return released.value;
}

/**
 * The app's message to a running subagent, as omp's Agent Hub chat sends it: a steering prompt on the subagent's own
 * session. Resolves once the message is accepted (queued into its turn, or its next turn started); a refusal is
 * thrown with omp's reason.
 */
export async function steerSubagent(
  roster: SubagentRoster,
  id: string,
  message: string,
  log: (line: string) => void,
): Promise<void> {
  const notRunning = new Error(`The subagent ${id} is not running.`);
  const owned = ownedRunning(roster, id);
  if (!owned) throw notRunning;
  let session: AgentSessionHandle;
  try {
    session = await AgentLifecycleManager.global().ensureLive(id);
  } catch {
    throw notRunning;
  }
  // The wait above lets the subagent finish, or another of the same name take the id.
  const current = ownedRunning(roster, id);
  if (current?.ref !== owned.ref || current.session !== session) throw notRunning;
  await give(session, id, message, log);
}

/**
 * The app's message to a subagent of this session that has ended: omp finds it by its transcript if this process has not
 * run it, restores it, as its Agent Hub does for a message typed there, and it goes on. One that still runs is steered.
 */
export async function wakeSubagent(
  roster: SubagentRoster,
  chatFile: string | undefined,
  id: string,
  message: string,
  log: (line: string) => void,
): Promise<void> {
  if (ownedRunning(roster, id) !== undefined) return steerSubagent(roster, id, message, log);
  const registry = AgentRegistry.global();
  await ensurePersistedRoster(registry, chatFile);
  const ref = registry.get(id);
  // The registry is the process's: it also has the main agent, and those of a session this chat has left.
  if (chatFile === undefined || ref?.kind !== "sub" || !isSessionTreeRef(ref, chatFile))
    throw new Error(`There is no subagent ${id}.`);
  await give(await AgentLifecycleManager.global().ensureLive(id), id, message, log);
}

/** Prompts a subagent's own session with the app's message; resolves once it is taken. */
async function give(
  session: AgentSessionHandle,
  id: string,
  message: string,
  log: (line: string) => void,
): Promise<void> {
  const accepted = Promise.withResolvers<void>();
  const unsubscribe = session.subscribe((event) => {
    if (event.type === "agent_start") accepted.resolve();
  });
  session.prompt(message, { streamingBehavior: "steer", throwOnDrop: true }).then(
    () => accepted.resolve(),
    (error: unknown) => {
      accepted.reject(error);
      log(
        `chat host: a message to subagent ${id} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    },
  );
  try {
    await accepted.promise;
  } catch (error) {
    throw new Error(
      `The subagent did not accept the message. ${asSentence(error instanceof Error ? error.message : String(error))}`,
    );
  } finally {
    unsubscribe();
  }
}
