/**
 * The chat's event stream: omp's session events as omp's SDK emits them, with a `messageId` on each message's start,
 * updates and end, so the server can tell messages apart while they stream. The same ids omp's own protocol hosts give
 * (omp 18.12.6 `modes/rpc/rpc-session-events.ts`): `msg-1`, `msg-2`, …, and a record that starts inside a streaming reply
 * (an advisor card, an IRC message) gets its own id while the reply keeps its.
 *
 * In the `delta` form a `message_update` carries only the increment: the message so far (`message`, beyond its role)
 * and the event's accumulated `partial` are dropped, which keeps a long reply from resending itself on every token.
 *
 * For a server that attaches to a running chat (D2), it keeps what is live: each unfinished message as omp has it so
 * far, and each tool that runs. `live()` gives them as events that bring a new server up to date.
 *
 * A stopped model loop goes out as omp's wires carry it (omp 18.21 `session/loop-end-wire.ts`): the session's
 * `agent_pause` (the run goes on) and its run-ending `agent_end` both become an `agent_end` flagged `isTerminal`,
 * `yielded` and `awaitingAsyncWork`, the shape chat hosts on an older omp send, so the server and pages read both alike.
 *
 * A summary somebody asked for (`/compact`) goes out as one omp makes by itself, which every page shows, with its Stop.
 */
import type { AgentSessionEvent } from "@oh-my-pi/pi-coding-agent/session/agent-session-events";
import { toWireEvent, type WireAgentEnd } from "@oh-my-pi/pi-coding-agent/session/loop-end-wire";
import type { AssistantMessageEvent } from "@omp-app/contracts/chat";
import type { ChatEvent, DeltaMessageUpdate, EventOptions } from "@omp-app/contracts/chat-host";
import { lightEvent } from "../chat-program/light-event";
import { withSecretPlaceholders } from "../omp-host/user-text";
import { known } from "./same-as-omp";

type MessageStart = Extract<AgentSessionEvent, { type: "message_start" }>;
type ToolStart = Extract<AgentSessionEvent, { type: "tool_execution_start" }>;
type ToolUpdate = Extract<AgentSessionEvent, { type: "tool_execution_update" }>;

/** A running tool's updates go out at most this often, the latest of them: omp sends one per chunk of output. */
export const TOOL_UPDATE_EVERY_MS = 250;

/** The timer the stream paces tool updates with; tests give their own. */
export interface StreamTimer {
  now(): number;
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const REAL_TIMER: StreamTimer = {
  now: () => Date.now(),
  setTimeout: (handler, ms) => setTimeout(handler, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class SessionEventStream {
  readonly #emit: (event: ChatEvent) => void;
  #messageUpdates: EventOptions["messageUpdates"] = "full";
  #messageCount = 0;
  /** Ids of started, unfinished messages; the last one is the message an update belongs to. */
  #open: string[] = [];
  /** Each unfinished message as omp has it so far, by its id. */
  readonly #messages = new Map<string, MessageStart["message"]>();
  /** Each tool that runs, by its call's id. */
  readonly #tools = new Map<string, ToolStart>();
  readonly #timer: StreamTimer;
  /** By call id: when its last update went out, and the newest one waiting for its turn. */
  readonly #paced = new Map<string, { sentAt: number; waiting?: ToolUpdate; handle?: unknown }>();

  constructor(emit: (event: ChatEvent) => void, timer: StreamTimer = REAL_TIMER) {
    // Cut here, not only by the server before it sends them on: a long run's end is megabytes, and the server reads each
    // line whole while every other chat waits.
    this.#emit = (event) => emit(lightEvent(event));
    this.#timer = timer;
  }

  /**
   * A tool's update: out at once when the last went out `TOOL_UPDATE_EVERY_MS` ago, otherwise it waits for its turn,
   * replacing an older one that waits (each carries the output so far, so the newest says all).
   */
  #toolUpdate(event: ToolUpdate): void {
    const id = event.toolCallId;
    const paced = this.#paced.get(id) ?? { sentAt: Number.NEGATIVE_INFINITY };
    this.#paced.set(id, paced);
    const due = paced.sentAt + TOOL_UPDATE_EVERY_MS - this.#timer.now();
    if (due <= 0 && paced.handle === undefined) {
      paced.sentAt = this.#timer.now();
      this.#emit(event);
      return;
    }
    paced.waiting = event;
    paced.handle ??= this.#timer.setTimeout(
      () => {
        paced.handle = undefined;
        const waiting = paced.waiting;
        paced.waiting = undefined;
        if (waiting === undefined || this.#paced.get(id) !== paced) return;
        paced.sentAt = this.#timer.now();
        this.#emit(waiting);
      },
      Math.max(0, due),
    );
  }

  /**
   * A tool that ended: an update of it still waiting is dropped, the end carries the result. A run that ended (`flush`):
   * the updates still waiting go out now, being a background job's, which goes on reporting on a call that returned.
   */
  #stopPacing(id: string | undefined, flush = false): void {
    for (const [key, paced] of this.#paced) {
      if (id !== undefined && key !== id) continue;
      if (paced.handle !== undefined) this.#timer.clearTimeout(paced.handle);
      this.#paced.delete(key);
      if (flush && paced.waiting !== undefined) this.#emit(paced.waiting);
    }
  }

  setOptions(options: EventOptions): EventOptions {
    this.#messageUpdates = options.messageUpdates;
    return { messageUpdates: this.#messageUpdates };
  }

  forward(event: AgentSessionEvent): void {
    switch (event.type) {
      case "message_start": {
        const messageId = this.#mintId();
        this.#open.push(messageId);
        const message = withSecretPlaceholders(event.message);
        this.#messages.set(messageId, message);
        // A reply's start goes out without words: its pieces come after it, from its first block's beginning on. By the
        // time omp says it began, it can hold some of them already; they showed, went as their block began, and came
        // again (a reply gone for a fifth of a second on a busy machine, 2026-12-28).
        const begun = message.role === "assistant" ? { ...message, content: [] } : message;
        this.#emit({ ...event, message: known(begun), messageId });
        return;
      }
      case "message_update": {
        let messageId = this.#open.at(-1);
        if (messageId === undefined) {
          messageId = this.#mintId();
          this.#open.push(messageId);
        }
        this.#messages.set(messageId, event.message);
        if (this.#messageUpdates === "delta") {
          this.#emit({
            type: "message_update",
            messageId,
            message: { role: known(event.message).role },
            assistantMessageEvent: withoutPartial(known(event.assistantMessageEvent)),
          });
        } else {
          this.#emit({
            ...event,
            message: known(event.message),
            assistantMessageEvent: known(event.assistantMessageEvent),
            messageId,
          });
        }
        return;
      }
      case "message_end": {
        const messageId = this.#open.pop() ?? this.#mintId();
        this.#messages.delete(messageId);
        this.#emit({ ...event, message: known(withSecretPlaceholders(event.message)), messageId });
        return;
      }
      case "tool_execution_start":
        this.#tools.set(event.toolCallId, event);
        this.#emit(event);
        return;
      case "tool_execution_update":
        this.#toolUpdate(event);
        return;
      case "tool_execution_end":
        this.#tools.delete(event.toolCallId);
        this.#stopPacing(event.toolCallId);
        this.#emit(event);
        return;
      case "agent_pause":
      case "agent_end":
        // A stopped loop leaves no message open; an end the stream never saw must not shift later ids.
        this.#open.length = 0;
        this.#messages.clear();
        this.#tools.clear();
        this.#stopPacing(undefined, true);
        this.#emit(known(toWireEvent(event) as WireAgentEnd));
        return;
      case "manual_compaction_start":
        this.#emit({ type: "auto_compaction_start", reason: "threshold", action: "context-full" });
        return;
      case "manual_compaction_end":
        this.#emit({
          type: "auto_compaction_end",
          action: "context-full",
          aborted: event.aborted,
          willRetry: false,
          result: event.result,
        });
        return;
      default:
        this.#emit(known(event));
    }
  }

  /**
   * What is live, for a server that attaches now: each unfinished message as a start that holds what omp has written so
   * far (later updates add to it), then each tool that runs.
   */
  live(): readonly ChatEvent[] {
    const messages = this.#open.flatMap((messageId): ChatEvent[] => {
      const message = this.#messages.get(messageId);
      return message === undefined
        ? []
        : [{ type: "message_start", message: known(message), messageId }];
    });
    return [...messages, ...this.#tools.values()];
  }

  #mintId(): string {
    this.#messageCount++;
    return `msg-${this.#messageCount}`;
  }
}

function withoutPartial(event: AssistantMessageEvent): DeltaMessageUpdate["assistantMessageEvent"] {
  if (!("partial" in event)) return event;
  const { partial: _partial, ...increment } = event;
  return increment;
}
