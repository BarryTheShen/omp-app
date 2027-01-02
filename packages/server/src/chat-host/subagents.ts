/**
 * The session's subagents (SDK plan H5.2f), on omp's own channels and registries, as omp's RPC subagent registry does it
 * (18.12.6 `modes/rpc/rpc-subagents.ts`; cancel and steer: `rpc-mode.ts:783-862`).
 * - The roster (`chat-program/helpers.ts`) keeps the running subagents from omp's lifecycle and progress channels; here
 *   the transcripts of finished ones are remembered, so the app can still read them.
 * - At the highest subscription level each subagent's own session events go out too.
 * - Only a running subagent of this session can be killed or steered.
 * - Progress goes out light (`lightProgress`): omp reports each running subagent every 150 ms with its whole brief and
 *   its recent calls' whole arguments, which sent a phone 84 MB in five minutes.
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
import { asSentence, firstLetters } from "@omp-app/contracts";
import type {
  SubagentEvent,
  SubagentMessagesParams,
  SubagentSubscriptionLevel,
  SubagentTranscript,
} from "@omp-app/contracts/chat-host";
import type { StreamTimer } from "../chat-program/events";
import { HelperRoster } from "../chat-program/helpers";

/** How many finished subagents' transcripts stay readable, as in omp. */
const REMEMBERED_TRANSCRIPTS = 256;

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

export class SubagentRoster extends HelperRoster {
  readonly #emit: (event: SubagentEvent) => void;
  readonly #bus: EventBus;
  /** Transcript files by subagent id, finished ones included, newest last. */
  readonly #transcripts = new Map<string, string>();
  /** What each came to by its last report, and by the end of its run before this one: the views show all of it. */
  readonly #counts = new Map<string, { readonly before: Counts; readonly all: Counts }>();
  /** Subagents of an earlier session: their late reports are dropped. */
  readonly #stale = new Set<string>();
  readonly #unsubscribe: (() => void)[];
  #unsubscribeEvents: (() => void) | undefined;

  constructor(bus: EventBus, emit: (event: SubagentEvent) => void, timer?: StreamTimer) {
    super(emit, timer);
    this.#bus = bus;
    this.#emit = emit;
    this.#unsubscribe = [
      bus.on(TASK_SUBAGENT_LIFECYCLE_CHANNEL, (data) =>
        this.#heardOf(data as SubagentLifecyclePayload),
      ),
      bus.on(TASK_SUBAGENT_PROGRESS_CHANNEL, (data) =>
        this.#reported(data as SubagentProgressPayload),
      ),
      // Every subagent reply's cost, whatever the level: the chat's part of its provider's window counts it.
      bus.on(TASK_SUBAGENT_EVENT_CHANNEL, (data) => this.#spend(data as SubagentEventPayload)),
    ];
  }

  override setLevel(level: SubagentSubscriptionLevel): void {
    if (level === "events")
      this.#unsubscribeEvents ??= this.#bus.on(TASK_SUBAGENT_EVENT_CHANNEL, (data) =>
        this.#event(data as SubagentEventPayload),
      );
    else {
      this.#unsubscribeEvents?.();
      this.#unsubscribeEvents = undefined;
    }
    super.setLevel(level);
  }

  /** Forgets the session's subagents after a session change; their late reports are dropped. */
  override clear(): void {
    for (const id of [...this.list().map((agent) => agent.id), ...this.#transcripts.keys()])
      rememberNewest(this.#stale, id, REMEMBERED_TRANSCRIPTS);
    this.#transcripts.clear();
    this.#counts.clear();
    super.clear();
  }

  dispose(): void {
    this.setLevel("off");
    for (const unsubscribe of this.#unsubscribe) unsubscribe();
  }

  /** The transcript a read may open: one of this session's subagents', never any other file. */
  transcriptFile(selector: SubagentMessagesParams): string {
    if (selector.subagentId) {
      const file =
        this.working(selector.subagentId)?.sessionFile ??
        this.#transcripts.get(selector.subagentId);
      if (!file)
        throw new Error(`Could not find the subagent or its session file. ${selector.subagentId}`);
      return file;
    }
    if (selector.sessionFile) {
      const known =
        this.list().some((snapshot) => snapshot.sessionFile === selector.sessionFile) ||
        [...this.#transcripts.values()].includes(selector.sessionFile);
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

  #heardOf(payload: SubagentLifecyclePayload): void {
    const existing = this.working(payload.id);
    const sessionFile = payload.sessionFile ?? existing?.sessionFile;
    if (!this.lifecycle(payload)) return;
    if (payload.status === "started") this.#stale.delete(payload.id);
    const counts = this.#counts.get(payload.id);
    if (existing === undefined && counts !== undefined) {
      // Another task's subagent of the same name has a transcript of its own.
      if (sessionFile === this.#transcripts.get(payload.id))
        this.#counts.set(payload.id, { before: counts.all, all: counts.all });
      else this.#counts.delete(payload.id);
    }
    this.#rememberTranscript(payload.id, sessionFile);
  }

  #reported(report: SubagentProgressPayload): void {
    const { id } = report.progress;
    if (this.#stale.has(id)) return;
    const sessionFile = report.sessionFile ?? this.working(id)?.sessionFile;
    const light = lightProgress(report);
    const before = this.#counts.get(id)?.before ?? NOTHING;
    const all = sum(before, light.progress);
    if (!this.progress({ ...light, progress: { ...light.progress, ...all } })) return;
    this.#counts.set(id, { before, all });
    this.#rememberTranscript(id, sessionFile);
  }

  #event(payload: SubagentEventPayload): void {
    if (this.#stale.has(payload.id)) return;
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
