/**
 * An agent's own message to all: its `broadcast` call (`app.broadcast`). Whatever runs behind an agent's wall can send that
 * request, whether or not its chat has the tool: the right, the number a day and the quotes are looked at here, each time.
 */
import {
  AGENT_BROADCASTS_A_DAY,
  type Agent,
  type AgentId,
  type Broadcast,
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

export interface AgentSendsContext {
  readonly book: BroadcastBook;
  /** The agent a chat works for, as its page is now; undefined: it is the user's own. */
  readonly agentOf: (chat: ThreadId) => Agent | undefined;
  readonly quotes: Pick<Quotes, "find">;
  /** Whether a thread is one of this agent's, which it may quote from. */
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
  return {
    agentCall: async ({ threadId }, raw, id) => {
      const agent = context.agentOf(threadId);
      if (agent?.sends !== true)
        return refusal(
          "The user does not allow you messages to all. Say it in your thread (thread_update).",
        );
      const call = BroadcastRequest.safeParse(raw);
      if (!call.success)
        return refusal(
          call.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`).join("; "),
        );
      const { text, to, hours, quotes: places } = call.data;
      let found: Found | null;
      try {
        found = await quotesAsked(context.quotes, places, threadId, (thread) =>
          context.sees(agent.id, thread),
        );
      } catch (error) {
        if (error instanceof WorkThreadRefused) return refusal(error.message);
        throw error;
      }
      const once = `${threadId} ${id}`;
      if (!book.has(once) && book.sentBy(agent.id, now() - DAY_MS).length >= AGENT_BROADCASTS_A_DAY)
        return refusal(
          `You sent ${AGENT_BROADCASTS_A_DAY} messages to all in the last 24 hours, as many as an agent may. Say it in your thread (thread_update).`,
        );
      const { broadcast, isNew } = book.add({
        by: { kind: "agent", agent: agent.id, name: agent.name },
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
        await context.note(threadId, quoted(sent, text, NOTED));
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
