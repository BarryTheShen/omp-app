import { type KnownWord, lookUp } from "@omp-app/contracts/chat";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import { agentRuns } from "../../agents/agentOrder";
import { agentsSaid, noAgentsSaid } from "../../agents/agentsSaid";
import { doingNow, helperName, stateSaid } from "../../agents/helpers";
import type { ChatController } from "../../chat/controller";
import { openInChat } from "../panel-state";

/** The colour of each state's dot. */
const DOT: Record<KnownWord<SubagentSnapshot["status"]>, string> = {
  pending: "bg-accent-ink",
  running: "bg-accent-ink",
  completed: "bg-ok",
  failed: "bg-bad",
  aborted: "bg-warn",
};

/**
 * The focused chat's subagents, compact, those that run on top (`agentsInOrder`): each one's name, kind and state, and
 * what it does now, in the words of the chat list. A click opens it in the chat's place, with its live transcript; on a
 * phone the details step aside for it (#18).
 */
export function AgentsPanel({ chat }: { readonly chat: ChatController | null }): ReactNode {
  if (chat === null) {
    return <p className="px-4 py-3 text-[0.8125rem] text-t3">Open a chat to see its agents.</p>;
  }
  return <AgentList key={chat.threadId ?? "new"} chat={chat} />;
}

function AgentList({ chat }: { readonly chat: ChatController }): ReactNode {
  const agents = useSyncExternalStore(chat.store.subscribe, () => chat.store.getSnapshot().agents);
  const unread = useSyncExternalStore(
    chat.store.subscribe,
    () => chat.store.getSnapshot().agentsUnread,
  );
  const known = useSyncExternalStore(
    chat.store.subscribe,
    () => chat.store.getSnapshot().agentsKnown,
  );
  // The chat came with its newest only; again after a read that failed.
  useEffect(() => {
    if (unread !== null && unread > 0) chat.readAllAgents();
  }, [chat, unread]);
  if (agents.length === 0) {
    return (
      <p className="px-4 py-3 text-[0.8125rem] text-t3">
        {noAgentsSaid(chat.threadId === null || known)}
      </p>
    );
  }
  const running = agents.filter(agentRuns).length;
  return (
    <section aria-label="Subagents" className="flex flex-col gap-1 px-2 py-3">
      <p className="px-2 pb-1 text-xs text-t3">
        {agentsSaid(running, agents.length + (unread ?? 0))}
      </p>
      <ul className="flex flex-col gap-0.5">
        {agents.map((agent) => {
          const said = stateSaid(agent);
          const now = agentRuns(agent) ? doingNow(agent) : undefined;
          const name = helperName(agent.id, agents);
          return (
            <li key={agent.id}>
              <button
                type="button"
                onClick={() => openInChat(() => chat.openHelper(agent.id))}
                aria-label={`${name}: ${agent.agent}, ${said}${now === undefined ? "" : `, ${now}`}`}
                className="flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-l1 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className={`size-1.5 shrink-0 rounded-full ${lookUp(DOT, agent.status, "bg-t4")}`}
                  />
                  <span className="min-w-0 truncate text-[0.8125rem] text-t1">{name}</span>
                </span>
                <span className="flex min-w-0 items-center gap-1.5 pl-3.5 text-xs text-t3">
                  <span className="shrink-0">{agent.agent}</span>
                  <span aria-hidden>·</span>
                  <span className="shrink-0">{said}</span>
                  {now !== undefined && (
                    <>
                      <span aria-hidden>·</span>
                      <span className="min-w-0 truncate">{now}</span>
                    </>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
