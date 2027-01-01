/**
 * Who gets a message to all, and when. It starts nothing: a chat at work reads it at its next step, any other with its next
 * turn, and a job of an agent's that begins while it counts in its first words.
 */
import {
  type AgentId,
  AppFailure,
  type Broadcast,
  type BroadcastId,
  BroadcastsPort,
  type BroadcastTo,
  type StreamKey,
  streamKey,
  type ThreadId,
} from "@omp-app/contracts";
import { isZone } from "../agents/next-wake";
import { refuseOthers } from "../authority/your-yes";
import type { ToTell } from "../ports/A0/context";
import type { PortHandlerContext, PortRegistration } from "../registry/ports";
import type { BroadcastBook, KeptBroadcast } from "./book";
import { BROADCAST_NOTICE_SOURCE, broadcastsForJob, broadcastWords } from "./words";

const HOUR_MS = 3_600_000;
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7/;

/** When a chat began, by its id: omp's begin with the time. One without it is from before those; one with none yet begins. */
function beganAt(chat: ThreadId): number {
  if (chat.startsWith("provisional-")) return Number.POSITIVE_INFINITY;
  return UUID_V7.test(chat) ? Number.parseInt(chat.slice(0, 8) + chat.slice(9, 13), 16) : 0;
}

/** What a job that begins reads of them. */
export interface JobReads {
  readonly texts: readonly string[];
  /** It began in this chat; null: it did not begin. */
  readonly end: (chat: ThreadId | null) => void;
}

export interface BroadcastsContext {
  readonly book: BroadcastBook;
  /** The agent a chat works for; undefined: it is the user's own. */
  readonly agentOf: (chat: ThreadId) => AgentId | undefined;
  /** Whether a chat of the user's own is a persistent agent. */
  readonly isPersistent: (chat: ThreadId) => boolean;
  /** Tells each chat at work what waits for it (`toTell`). */
  readonly tellAtWork: () => void;
  /** Whether what comes over this connection is the user's own word (`authority/seal.ts`). */
  readonly counts: (connectionId: string) => boolean;
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  readonly now?: () => number;
}

export interface Broadcasts {
  readonly registration: PortRegistration;
  readonly toTell: ToTell;
  /** For the first words of a job of this agent's that begins now. */
  readonly atStart: (agent: AgentId) => JobReads;
}

export function createBroadcasts(context: BroadcastsContext): Broadcasts {
  const { book, agentOf, tellAtWork, now = Date.now } = context;
  book.subscribe(() => {
    context.publish(streamKey(BroadcastsPort.name, "changed"), { at: now() });
  });
  /** The agents with a job that begins: its chat works before it is known to have read them in its first words. */
  const starting = new Set<AgentId>();

  /** The user's chats that were there as it was sent, and every job of an agent's that did not begin with it. */
  const isFor = (kept: KeptBroadcast, chat: ThreadId, agent: AgentId | undefined): boolean =>
    chat !== kept.from &&
    (agent === undefined
      ? (context.isPersistent(chat) ? kept.to.agents : kept.to.chats) &&
        beganAt(chat) <= kept.at &&
        !kept.chats.includes(chat)
      : kept.to.agents && !kept.jobs.includes(chat) && !starting.has(agent));

  return {
    toTell: {
      waiting: (chat) => {
        const counting = book.counting();
        if (counting.length === 0) return [];
        const agent = agentOf(chat);
        return counting
          .filter((kept) => isFor(kept, chat, agent))
          .map((kept) => ({
            id: kept.id,
            source: BROADCAST_NOTICE_SOURCE,
            text: broadcastWords(kept),
          }));
      },
      told: (chat, id) => {
        const agent = agentOf(chat);
        if (agent === undefined) book.chatHas(id, chat);
        else book.agentHas(id, agent, chat);
      },
    },
    atStart: (agent) => {
      const counting = book.counting().filter(({ to }) => to.agents);
      starting.add(agent);
      return {
        texts: broadcastsForJob(counting),
        end: (chat) => {
          starting.delete(agent);
          if (chat !== null) for (const { id } of counting) book.agentHas(id, agent, chat);
          // One that was sent while the job began.
          tellAtWork();
        },
      };
    },
    registration: {
      port: BroadcastsPort,
      context,
      handlers: {
        list: () => ({ broadcasts: book.list() }),
        send: (args: unknown, { connectionId }: PortHandlerContext): Broadcast => {
          const { text, to, hours, zone, call } = args as {
            text: string;
            to: BroadcastTo;
            hours: number | null;
            zone: string;
            call: string;
          };
          refuseOthers(context.counts(connectionId), "Send the message");
          if (!isZone(zone))
            throw new AppFailure({
              code: "invalid_args",
              message: `This server does not know the time zone "${zone}".`,
              retryable: false,
            });
          const { broadcast, isNew } = book.add({
            by: { kind: "person" },
            from: null,
            text,
            quotes: [],
            to,
            until: hours === null ? null : now() + hours * HOUR_MS,
            zone,
            call,
          });
          if (isNew) tellAtWork();
          return broadcast;
        },
        takeBack: (args: unknown, { connectionId }: PortHandlerContext): Broadcast => {
          refuseOthers(context.counts(connectionId), "Withdraw the message");
          const taken = book.takeBack((args as { id: BroadcastId }).id);
          if (taken !== null) return taken;
          throw new AppFailure({
            code: "not_found",
            message: "This message no longer exists.",
            retryable: false,
          });
        },
      },
    },
  };
}
