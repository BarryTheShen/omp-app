import type { AccessActivity, AccessMachine, ThreadId } from "@omp-app/contracts";
import { ChevronDown, ChevronRight, CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ChatTarget } from "../../chat/controller";
import { useSavedTitle } from "../../chat/savedTitles";
import { moment } from "../../clock";

export type OpenChat = ((target: ChatTarget) => void) | undefined;

/** One thing that ran: its command line, where, when, how it ended, and whether the machine's signature checked out. */
function ActivityRow({
  activity,
  openChat,
}: {
  readonly activity: AccessActivity;
  readonly openChat: OpenChat;
}): ReactNode {
  const { threadId } = activity;
  const { record } = activity;
  // The chat's name as the chat list has it (undefined for a chat the list has not read).
  const chat = useSavedTitle(threadId as ThreadId | null);
  const seconds =
    record.endedAt === null
      ? 0
      : Math.max(0, Math.round((Date.parse(record.endedAt) - Date.parse(record.startedAt)) / 1000));
  // No exit code: its session was cut off or access turned off while it ran.
  const ended =
    record.endedAt === null
      ? "running"
      : record.exitCode === null
        ? `ended with its session · ${seconds} s`
        : `exit code ${record.exitCode} · ${seconds} s`;
  return (
    <li className="flex flex-col gap-0.5 border-b border-l1 py-2">
      <code className="font-mono text-[0.75rem] text-t1 [overflow-wrap:anywhere]">
        {record.command}
      </code>
      <span className="text-xs text-t3">
        {moment(record.startedAt)} · {ended}
        {record.sudo ? " · sudo allowed" : ""}
        {activity.threadId === null
          ? " · not from a chat"
          : chat === undefined
            ? ""
            : ` · “${chat}”`}
      </span>
      {!activity.verified && (
        <span className="flex items-center gap-1 text-xs text-bad-ink">
          <CircleAlert aria-hidden className="size-3.5" />
          The computer's signature could not be verified. This record may be inaccurate.
        </span>
      )}
      {threadId !== null && openChat !== undefined && (
        <button
          type="button"
          className="self-start text-xs text-accent-ink underline-offset-2 hover:underline max-sm:min-h-11"
          onClick={() =>
            openChat({ kind: "existing", threadId: threadId as ThreadId, sessionFile: null })
          }
        >
          {chat === undefined ? "Open the chat" : `Open “${chat}”`}
        </button>
      )}
    </li>
  );
}

/** What ran on a computer: the button that opens it, and the list; null while it is folded. */
export interface WhatRan {
  readonly button: ReactNode;
  readonly list: ReactNode | null;
}

export function whatRan(
  machine: AccessMachine,
  open: boolean,
  /** Newest first; null until it is read. */
  history: readonly AccessActivity[] | null,
  onToggle: () => void,
  openChat: OpenChat,
): WhatRan {
  const Chevron = open ? ChevronDown : ChevronRight;
  return {
    button: (
      <Button
        size="sm"
        variant="ghost"
        aria-expanded={open}
        aria-label={`History of ${machine.alias}`}
        onClick={onToggle}
        className="-mr-2 ml-auto text-t3 max-sm:h-11"
      >
        History
        <Chevron aria-hidden />
      </Button>
    ),
    list: open ? (
      <ul aria-label={`What ran on ${machine.alias}`} className="mt-2 border-t border-l1">
        {history === null || history.length === 0 ? (
          <li className="py-2 text-xs text-t3">
            {history === null ? "Loading history…" : "No commands have run on this computer."}
          </li>
        ) : (
          history.map((activity) => (
            <ActivityRow key={activity.record.seq} activity={activity} openChat={openChat} />
          ))
        )}
      </ul>
    ) : null,
  };
}
