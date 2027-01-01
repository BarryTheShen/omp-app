import type { AppClient } from "@omp-app/client";
import type { ChatHelpers, ThreadId } from "@omp-app/contracts";
import { SessionFilePath } from "@omp-app/contracts";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { agentRuns } from "../agents/agentOrder";
import { doingNow, helperName, STATE_WORDS, workedFor } from "../agents/helpers";
import { shortLength } from "../lengths";
import type { ListHold } from "./listHold";
import { useHelperRows } from "./useHelpers";

/** One of a chat's helpers, as the list opens it. */
export interface HelperOfChat {
  readonly chat: ThreadId;
  readonly id: string;
  readonly file: SessionFilePath | null;
}

/** What the rows of every chat's helpers need of the list. */
export interface HelpersHost {
  readonly client: AppClient;
  readonly counts: ReadonlyMap<ThreadId, ChatHelpers>;
  /** The chats whose helpers show under them. */
  readonly unfolded: ReadonlySet<string>;
  readonly onFold: (chat: ThreadId) => void;
  readonly hold: ListHold;
  /** The helper in the middle of the window. */
  readonly shown: Pick<HelperOfChat, "chat" | "id"> | null;
  readonly onOpen: (helper: HelperOfChat) => void;
  /** Shows the chat with its list of all of them. */
  readonly onAll: (chat: ThreadId) => void;
}

/** The arrow at the end of a chat's row, which unfolds its helpers. `said`: "3 subagents, 2 working". */
export function HelpersArrow({
  said,
  open,
  onFold,
}: {
  readonly said: string;
  readonly open: boolean;
  readonly onFold: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      data-tour="helpers"
      aria-expanded={open}
      aria-label={said}
      title={said}
      className="grid size-6 shrink-0 place-items-center rounded-sm text-t3 outline-none hover:bg-l2 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:size-11 tablet:size-11"
      onClick={onFold}
    >
      <ChevronRight
        aria-hidden="true"
        className={cn("size-3.5 transition-transform", open && "rotate-90")}
      />
    </button>
  );
}

const ROW =
  "flex h-8 w-full min-w-0 items-center gap-2 rounded-md pr-2 pl-6 text-left text-xs text-t2 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:text-t1 max-sm:h-11 tablet:h-11";

/**
 * A chat's helpers under it: at most eight, those that work first, each with what it does and for how long. A click opens
 * one in the middle; the last row leads to all of them, where there is more than one. That hangs on the rows, not
 * on the number still to be read, so that nothing moves as it comes. While they are folded nothing of this is there.
 */
export function HelperRows({
  host,
  chat,
  title,
}: {
  readonly host: HelpersHost;
  readonly chat: ChatHelpers;
  /** The chat's. */
  readonly title: string;
}): ReactNode {
  const { rows, total, coming, now } = useHelperRows(host.client, chat, host.hold);
  return (
    <li>
      <ul aria-label={`Subagents of ${title}`}>
        {rows.map((agent) => {
          const works = agentRuns(agent);
          const name = helperName(agent.id, rows);
          const doing = (works ? doingNow(agent) : undefined) ?? STATE_WORDS[agent.status];
          const ran = workedFor(agent, now);
          const time = ran === null ? null : shortLength(ran);
          return (
            <li key={agent.id} className="rounded-md hover:bg-l1 has-[[aria-current=true]]:bg-l2">
              <button
                type="button"
                className={ROW}
                aria-current={
                  host.shown?.chat === chat.threadId && host.shown.id === agent.id
                    ? "true"
                    : undefined
                }
                aria-label={[name, doing, time].filter((part) => part !== null).join(", ")}
                onClick={() =>
                  host.onOpen({
                    chat: chat.threadId,
                    id: agent.id,
                    file: SessionFilePath.safeParse(agent.sessionFile).data ?? null,
                  })
                }
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    works && "bg-live",
                    agent.status === "failed" && "bg-bad",
                  )}
                />
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="flex min-w-0 gap-2">
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {time !== null && (
                      <span className="shrink-0 text-[11px] text-t3 tabular-nums">{time}</span>
                    )}
                  </span>
                  <span className="truncate text-[11px] text-t3">{doing}</span>
                </span>
              </button>
            </li>
          );
        })}
        {Array.from({ length: coming }, (_, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: empty room, one like the other
          <li key={at} aria-hidden="true" className="h-8 max-sm:h-11 tablet:h-11" />
        ))}
        {rows.length + coming > 1 && (
          <li className="rounded-md hover:bg-l1">
            <button
              type="button"
              className={cn(ROW, "pl-[38px] text-t3")}
              aria-label={`All ${total ?? ""} subagents of ${title}`.replace("  ", " ")}
              onClick={() => host.onAll(chat.threadId)}
            >
              All{total === null || total === 0 ? "" : ` ${total}`}
            </button>
          </li>
        )}
      </ul>
    </li>
  );
}
