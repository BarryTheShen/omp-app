/**
 * An agent's own message to all: the `broadcast` call (`app.broadcast`) of a persistent agent, which is a chat, or of an
 * agent that works job by job. Every chat has the tool, and whatever runs behind such an agent's wall can send the request
 * without it: the right, the number a day and the quotes are looked at here, each time.
 */
import {
  AGENT_BROADCASTS_A_DAY,
  type Agent,
  type AgentId,
  type Broadcast,
  type BroadcastBy,
  type BroadcastTo,
  type ThreadId,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { BroadcastRequest } from "@omp-app/contracts/chat-host";
import { refusal } from "../agents/notes";
import { quoted, timeIn } from "../agents/words";
import { type Found, type Quotes, quotesAsked } from "../authority/quotes";
import type { OwnToolAnswers } from "../ports/A0/context";
import { WorkThreadRefused } from "../threads/store";
import type { BroadcastBook } from "./book";
import { whom } from "./words";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** How much of it the job's thread shows. */
const NOTED = 1_000;
const TO: Record<BroadcastRequest["to"], BroadcastTo> = {
  agents: { agents: true, chats: false },
  chats: { agents: false, chats: true },
  all: { agents: true, chats: true },
};

/** Whoever would send one from a chat, as things are now. */
interface Sender {
  readonly by: BroadcastBy;
  readonly sees?: (thread: WorkThreadSummary) => boolean;
  readonly note?: (text: string) => Promise<void>;
}

export interface AgentSendsContext {
  readonly book: BroadcastBook;
  /** The agent a chat does a job for, as its page is now; undefined: it is the user's own. */
  readonly agentOf: (chat: ThreadId) => Agent | undefined;
  /** Whether a chat of the user's own may: a persistent agent they allow it. */
  readonly mayTellAll: (chat: ThreadId) => boolean;
  /** A chat's name as the chat list has it. */
  readonly titleOf: (chat: ThreadId) => Promise<string | null>;
  readonly quotes: Pick<Quotes, "find">;
  /** Whether a thread is one of this agent's, which it may quote from; the user's own chats quote from each. */
  readonly sees: (agent: AgentId, thread: WorkThreadSummary) => boolean;
  /** Tells each chat at work what waits for it. */
  readonly tellAtWork: () => void;
  /** Says something in the thread of the job this chat does, as the app. */
  readonly note: (chat: ThreadId, text: string) => Promise<void>;
  /** The time zone an agent's times are written in: the server's own. */
  readonly zone: string;
  readonly now?: () => number;
}

export function answerAgentSends(context: AgentSendsContext): OwnToolAnswers {
  const { book, zone, now = Date.now } = context;
  const until = (sent: Broadcast): string =>
    sent.until === null ? "" : `, until ${timeIn(zone, sent.until)} (${zone})`;
  /** A string: what the chat is told instead. */
  const senderOf = async (chat: ThreadId): Promise<Sender | string> => {
    const agent = context.agentOf(chat);
    if (agent === undefined)
      return context.mayTellAll(chat)
        ? { by: { kind: "chat", chat, name: (await context.titleOf(chat)) ?? "Untitled chat" } }
        : 'The user has not allowed this chat messages to all. They give that to a persistent agent only, in its menu in the chat list ("May message everyone"). Open a thread for the one chat that needs it (thread_open), or tell the user what you would send.';
    return agent.sends === true
      ? {
          by: { kind: "agent", agent: agent.id, name: agent.name },
          sees: (thread) => context.sees(agent.id, thread),
          note: (text) => context.note(chat, text),
        }
      : "The user does not allow you messages to all. Say it in your thread (thread_update).";
  };
  return {
    agentCall: async ({ threadId }, raw, id) => {
      const sender = await senderOf(threadId);
      if (typeof sender === "string") return refusal(sender);
      const call = BroadcastRequest.safeParse(raw);
      if (!call.success)
        return refusal(
          call.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`).join("; "),
        );
      const { text, to, hours, quotes: places } = call.data;
      let found: Found | null;
      try {
        found = await quotesAsked(context.quotes, places, threadId, sender.sees);
      } catch (error) {
        if (error instanceof WorkThreadRefused) return refusal(error.message);
        throw error;
      }
      const once = `${threadId} ${id}`;
      if (
        !book.has(once) &&
        book.sentBy(sender.by, now() - DAY_MS).length >= AGENT_BROADCASTS_A_DAY
      )
        return refusal(
          `You sent ${AGENT_BROADCASTS_A_DAY} messages to all in the last 24 hours, as many as an agent may. Say it in your thread (thread_update).`,
        );
      const { broadcast, isNew } = book.add({
        by: sender.by,
        from: threadId,
        text,
        quotes: [...(found?.quotes ?? [])],
        to: TO[to],
        until: now() + hours * HOUR_MS,
        zone,
        call: once,
      });
      const sent = `Sent to ${whom(broadcast.to)}${until(broadcast)}`;
      if (isNew) {
        context.tellAtWork();
        await sender.note?.(quoted(sent, text, NOTED));
      }
      return {
        content: [
          {
            type: "text",
            text: `${sent}. A chat at work reads it at its next step, any other with its next turn. The user sees it and can take it back.`,
          },
        ],
      };
    },
  };
}
