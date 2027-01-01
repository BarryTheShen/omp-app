import type { AgentId, AgentRow, ThreadId } from "@omp-app/contracts";
import { cn } from "cn";
import { Clock, Power } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { helpersSaid } from "../agents/helpers";
import type { ChatTarget } from "../chat/controller";
import { useMinute } from "../panels/workbench/threads";
import { HelperRows, HelpersArrow, type HelpersHost } from "../sidebar/HelperRows";
import {
  type AgentMark,
  chatsUnder,
  type JobChat,
  markOf,
  rowLabel,
  rowLine,
  weekWords,
} from "./words";

const ROW =
  "flex w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-t2 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:text-t1";

/** A row's mark, as a chat's: a dot for one that asks or works; a clock for jobs that wait, a switch for one turned off. */
export function Mark({ mark }: { readonly mark: AgentMark }): ReactNode {
  if (mark === "waiting")
    return <Clock aria-hidden="true" className="-mx-[3px] size-3 shrink-0 text-t3" />;
  if (mark === "off")
    return <Power aria-hidden="true" className="-mx-[3px] size-3 shrink-0 text-t3" />;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        mark === "asks" && "bg-warn",
        mark === "working" && "bg-live",
      )}
    />
  );
}

/**
 * The agents of the chat list: each with what it does now or what wakes it next and what it used in seven days, and under
 * it the chats of its jobs that are open. A click opens its page; one on a job, that job's chat.
 */
export function AgentRows({
  agents,
  agentShown,
  chatShown,
  onAgent,
  onChat,
  helpers,
}: {
  readonly agents: readonly AgentRow[];
  /** The agent whose page is in front, and the chat that is. */
  readonly agentShown: AgentId | null;
  readonly chatShown: ThreadId | null;
  readonly onAgent: (id: AgentId) => void;
  readonly onChat: (target: ChatTarget) => void;
  /** The helpers of its jobs' chats, as those of any chat. */
  readonly helpers: HelpersHost;
}): ReactNode {
  const now = useMinute();
  return (
    <ul>
      {agents.map((agent) => {
        const mark = markOf(agent);
        const used = weekWords(agent);
        const chats = chatsUnder(agent);
        return (
          <li key={agent.id}>
            <div className="rounded-md hover:bg-l1 has-[[aria-current=true]]:bg-l2">
              <button
                type="button"
                className={cn(ROW, "min-h-8 py-1 max-sm:min-h-11 tablet:min-h-11")}
                aria-current={agentShown === agent.id ? "true" : undefined}
                aria-label={rowLabel(agent, now)}
                onClick={() => onAgent(agent.id)}
              >
                <Mark mark={mark} />
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate">{agent.name}</span>
                  <span
                    className={cn(
                      "truncate text-[11px]",
                      mark === "asks" ? "text-warn-ink" : "text-t3",
                    )}
                  >
                    {rowLine(agent, now)}
                  </span>
                </span>
                {used !== null && (
                  <span
                    className="shrink-0 text-[11px] text-t3 tabular-nums"
                    title="Used in the last seven days"
                  >
                    {used}
                  </span>
                )}
              </button>
            </div>
            {chats.length > 0 && (
              <ul aria-label={`Chats of ${agent.name}`}>
                {chats.map((job) => {
                  const count = helpers.counts.get(job.chat);
                  const open = count !== undefined && helpers.unfolded.has(job.chat);
                  return (
                    <Fragment key={job.chat}>
                      <JobRow
                        job={job}
                        shown={
                          job.chat === chatShown || (job.chat === helpers.shown?.chat && !open)
                        }
                        onOpen={() =>
                          onChat({
                            kind: "existing",
                            threadId: job.chat,
                            sessionFile: null,
                            folder: job.folder,
                          })
                        }
                        arrow={
                          count !== undefined && (
                            <HelpersArrow
                              said={helpersSaid(count.working, count.recent)}
                              open={open}
                              onFold={() => helpers.onFold(job.chat)}
                            />
                          )
                        }
                      />
                      {open && <HelperRows host={helpers} chat={count} title={job.title} />}
                    </Fragment>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function JobRow({
  job,
  shown,
  onOpen,
  arrow,
}: {
  readonly job: JobChat;
  readonly shown: boolean;
  readonly onOpen: () => void;
  /** What shows its chat's helpers; its tip says how many, as the row is one line high. */
  readonly arrow: ReactNode;
}): ReactNode {
  return (
    <li className="flex items-center rounded-md hover:bg-l1 has-[[aria-current=true]]:bg-l2">
      <button
        type="button"
        className={cn(ROW, "h-7 pl-6 text-xs max-sm:h-11 tablet:h-11")}
        aria-current={shown ? "true" : undefined}
        aria-label={job.label}
        onClick={onOpen}
      >
        <Mark mark={job.mark} />
        <span className="min-w-0 flex-1 truncate">{job.title}</span>
      </button>
      {arrow}
    </li>
  );
}
