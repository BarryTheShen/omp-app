import type { WorkThreadSummary } from "@omp-app/contracts";
import { Gauge } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChatController } from "../chat/controller";
import { dashboardLabel } from "../dashboard/waiting";
import { KEYS, keycap } from "../keys/table";
import { hidePanel, showPanel, usePanelState } from "./panel-state";
import { PANELS } from "./registry";
import { newIn, useWorkbenchWaiting } from "./workbench/threads";

/**
 * The side panel's opener, along the window's right edge where the panel opens: one button per panel. A click shows the
 * panel on that one, or hides it when it shows that one already; the button of the panel shown is pressed. Under them,
 * the dashboard (#2836), with what waits there (D7).
 */
export function PanelRail({
  chat,
  onDashboard,
  dashboardWaiting,
  workThreads,
}: {
  /** The focused pane's chat: the Questions and Workbench buttons count what of it waits for you. */
  readonly chat: ChatController | null;
  readonly onDashboard: () => void;
  /** Every chat's open questions and the to-dos due, for the dashboard button's count. */
  readonly dashboardWaiting: number;
  /** Every chat's Workbench threads (null until read): the focused chat's that wait on you are counted. */
  readonly workThreads: readonly WorkThreadSummary[] | null;
}): ReactNode {
  const { open, panel } = usePanelState();
  // What stops the chat (omp's questions, a plan) and its threads that wait on you: counted on Workbench's button.
  const workbenchWaiting = useWorkbenchWaiting(chat, workThreads);
  // Its threads with something new since you read them: a dot, when nothing waits on you there (the count says more).
  const workbenchNew = newIn(chat?.threadId ?? null, workThreads);
  return (
    <nav
      aria-label="Side panel"
      data-tour="side-panel-rail"
      // As short as the page: a phone held sideways with its keyboard up leaves 193 pt, and a rail as tall as its
      // buttons held the row (and the message box with it) under the keyboard (#2824). It scrolls instead.
      className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto pt-1.5 [scrollbar-width:none]"
    >
      {PANELS.map((item) => {
        const shown = open && item.id === panel;
        const count = item.id === "workbench" ? workbenchWaiting : 0;
        const fresh = item.id === "workbench" && count === 0 && workbenchNew > 0;
        const label =
          count > 0
            ? `${item.title}, ${count} waiting for you`
            : fresh
              ? `${item.title}, ${workbenchNew} with news`
              : item.title;
        return (
          <Tooltip key={item.id}>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={label}
                  aria-pressed={shown}
                  className="relative text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1 tablet:size-11"
                  onClick={() => (shown ? hidePanel() : showPanel(item.id))}
                />
              }
            >
              <item.icon />
              {count > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground"
                >
                  {count}
                </span>
              )}
              {fresh && (
                <span
                  data-new=""
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 size-2 rounded-full bg-primary"
                />
              )}
            </TooltipTrigger>
            <TooltipContent side="left">
              {label} · {keycap(KEYS.sidePanel)} shows or hides the panel
            </TooltipContent>
          </Tooltip>
        );
      })}
      <div aria-hidden="true" className="my-0.5 h-px w-5 shrink-0 bg-l2" />
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              data-tour="dashboard-button"
              variant="ghost"
              size="icon-sm"
              aria-label={dashboardLabel(dashboardWaiting)}
              aria-keyshortcuts="Control+Shift+D"
              className="relative text-t3 hover:text-t1 tablet:size-11"
              onClick={onDashboard}
            />
          }
        >
          <Gauge />
          {dashboardWaiting > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground"
            >
              {dashboardWaiting}
            </span>
          )}
        </TooltipTrigger>
        <TooltipContent side="left">
          {dashboardWaiting > 0
            ? `Dashboard: ${dashboardWaiting} waiting (questions, to-dos due)`
            : "Dashboard: questions, the to-do list, usage and statistics"}{" "}
          · {keycap(KEYS.dashboard)}
        </TooltipContent>
      </Tooltip>
    </nav>
  );
}
