/**
 * What a chat showed beyond its file as it was last seen on this device: what came by events, what was sent since, the
 * reply as far as it was written. The copy kept of a chat (`windowCache.ts`, the phone's `chatCache.ts`) holds its file's
 * entries alone, so a chat opened again ended one message earlier and looked finished until the server had answered.
 * `ChatStore.left` makes it and `ChatStore.takeUp` shows it again. It is only ever shown: what is still to be sent is
 * kept apart (`unsent.ts`).
 */

import { lightEntry } from "@omp-app/contracts";
import type { AssistantMessage, SessionEntry } from "@omp-app/contracts/chat";
import type { ChatHostImage, PlanModeStatus } from "@omp-app/contracts/chat-host";
import { startOf } from "../agents/agentOrder";
import type { KnownAgent } from "../agents/endedAgent";
import { NEWEST_AGENTS } from "../agents/endedRead";

/** A message sent from here that the server has, whose copy in the chat was not heard of yet. */
export interface SaidBefore {
  readonly text: string;
  readonly images: readonly ChatHostImage[];
  /** When it was sent, and the newest entry of the file shown then: the chat's own copy comes after both. */
  readonly at: number;
  readonly after: string | null;
}

export interface PendingBefore extends SaidBefore {
  /** Stop was pressed since, and nothing said yet whether its turn had begun. */
  readonly stopped?: true;
}

/** One that waited for the reply's end, in omp's queue or on its way there. */
export interface WaitedBefore extends SaidBefore {
  readonly queue: "steering" | "followUp";
  /** Nothing said yet that omp's queue has it: with the reply over by then, it began a turn of its own. */
  readonly begins?: true;
}

/** A reply that was cut off, and the key of the message it stands under. */
export interface CutReply {
  readonly entry: SessionEntry;
  readonly under: string;
}

export interface ChatLeft {
  /** The file's newest entry shown: all of this comes after it. */
  readonly after: string | null;
  /** What came by events. */
  readonly rows: readonly SessionEntry[];
  /** The message shown since Send. */
  readonly pending: PendingBefore | null;
  readonly queue: readonly WaitedBefore[];
  readonly stream: AssistantMessage | null;
  /** The replies that omp ended in, which no file has. (Not in one kept by an app from before.) */
  readonly cuts?: readonly CutReply[];
  readonly working: boolean;
  /** Plan mode while it is on: without its mark the chat looks as if omp may change files. */
  readonly planMode: PlanModeStatus | null;
  /** Its subagents, the ones on top of their list, and how many more there are. */
  readonly agents: { readonly known: readonly KnownAgent[]; readonly unread: number };
}

/** How much of the steps that came by events is kept. */
const ROWS_BYTES = 128 * 1024;

/** The newest of `rows` that fit, as a window brings them (`lightEntry`), and all that the person said among them. */
export function lightRows(rows: readonly SessionEntry[]): readonly SessionEntry[] {
  let room = ROWS_BYTES;
  return rows
    .map((row) => lightEntry(row as unknown as Record<string, unknown>) as unknown as SessionEntry)
    .reverse()
    .filter((row) => {
      if (row.type === "message" && row.message.role === "user") return true;
      // Once one does not fit, none before it does: what is kept has no gap but the one at its start.
      room = room < 0 ? room : room - JSON.stringify(row).length;
      return room >= 0;
    })
    .reverse();
}

/** The reply being written, as a window would bring it. */
export const lightReply = (message: AssistantMessage): AssistantMessage =>
  (lightEntry({ type: "message", id: "", message }) as { readonly message: AssistantMessage })
    .message;

/**
 * The subagents on top of `listed` (as `agentsInOrder` has them), without what each was told and did, and how many more
 * there are beside the `unread`.
 */
export const lightAgents = (listed: readonly KnownAgent[], unread: number): ChatLeft["agents"] => ({
  known: listed.slice(0, NEWEST_AGENTS).map((agent) => {
    const { task: _task, assignment: _assignment, progress: _progress, ...light } = agent;
    return { ...light, startedAt: startOf(agent) };
  }),
  unread: unread + Math.max(0, listed.length - NEWEST_AGENTS),
});

/** Whether `entries` end with a reply that is over: one that calls a tool goes on. */
export function endsWithReply(entries: readonly SessionEntry[]): boolean {
  const last = entries.findLast((entry) => entry.type === "message");
  return (
    last?.type === "message" &&
    last.message.role === "assistant" &&
    last.message.stopReason !== "toolUse"
  );
}

/** How much a reply says, thinking aside (a kept one has none of it). */
export const saidLength = ({ content }: AssistantMessage): number =>
  content.reduce((sum, block) => sum + (block.type === "text" ? block.text.length : 1), 0);
