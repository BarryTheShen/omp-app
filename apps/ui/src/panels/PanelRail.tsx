import { LayoutDashboard } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChatController } from "../chat/controller";
import { useLacks } from "../chat/useLacks";
import { dashboardLabel } from "../dashboard/waiting";
import { KEYS, keycap } from "../keys/table";
import { hidePanel, showPanel, usePanelState } from "./panel-state";
import { panelsOf } from "./registry";
import { type ListState, litColor, litOf, newIn } from "./workbench/threads";

/** A button of the rail in a wide window: its word under its sign. */
const WORDED =
  "min-[1600px]:h-auto min-[1600px]:w-[4.75rem] min-[1600px]:flex-col min-[1600px]:gap-1 min-[1600px]:px-1 min-[1600px]:py-1.5";
const Word = ({ children }: { readonly children: string }): ReactNode => (
  <span
    aria-hidden="true"
    className="hidden text-center text-[10px] leading-3 whitespace-normal min-[1600px]:block"
  >
    {children}
  </span>
);

/**
 * The side panel's opener, along the window's right edge where the panel opens: one button per panel. A click shows the
 * panel on that one, or hides it when it shows that one already; the button of the panel shown is pressed. Under them,
 * the dashboard (#2836), with what waits there (D7): pressed while it is in the middle, and then it gives back what was
 * there before.
 */
export function PanelRail({
  chat,
  onDashboard,
  dashboardShown,
  dashboardWaiting,
  workbenchWaiting,
  workThreads,
}: {
  /** The chat in the middle: Workbench's button tells of it. */
  readonly chat: ChatController | null;
  readonly onDashboard: () => void;
  readonly dashboardShown: boolean;
  /** Every chat's open questions and the to-dos due, for the dashboard button's count. */
  readonly dashboardWaiting: number;
  /** What of the focused chat waits on you (`useWorkbenchWaiting`): counted on Workbench's button. */
  readonly workbenchWaiting: number;
  /** Every chat's Workbench threads: the button lights up for the focused chat's with news. */
  readonly workThreads: ListState;
}): ReactNode {
  const { open, panel } = usePanelState();
  // Its threads with something new since you read them: the button's icon lights up for them (in the accent), as it
  // does amber while something waits on you there (the count says how much).
  const workbenchNew = newIn(chat?.threadId ?? null, workThreads);
  const lacks = useLacks(chat);
  return (
    <nav
      aria-label="Side panel"
      data-tour="side-panel-rail"
      // As short as the page: a phone held sideways with its keyboard up leaves 193 pt, and a rail as tall as its
      // buttons held the row (and the message box with it) under the keyboard (#2824). It scrolls instead.
      className="flex min-h-0 flex-col items-center gap-1 overflow-y-auto pt-1.5 [scrollbar-width:none]"
    >
      {panelsOf(lacks).map((item) => {
        const shown = open && item.id === panel;
        const count = item.id === "workbench" ? workbenchWaiting : 0;
        const lit = litOf(count > 0, item.id === "workbench" && workbenchNew > 0);
        const label =
          lit === "waits"
            ? `${item.title}, ${count} waiting for you`
            : lit === "news"
              ? `${item.title}, ${workbenchNew} with updates`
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
                  data-lit={lit}
                  className={`relative aria-pressed:bg-l2 aria-pressed:text-t1 tablet:size-11 ${WORDED} ${litColor(lit, "text-t3 hover:text-t1")}`}
                  onClick={() => (shown ? hidePanel() : showPanel(item.id))}
                />
              }
            >
              <item.icon />
              <Word>{item.title}</Word>
              {count > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground"
                >
                  {count}
                </span>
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
              aria-pressed={dashboardShown}
              aria-keyshortcuts="Control+Shift+D"
              className={`relative text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1 tablet:size-11 ${WORDED}`}
              onClick={onDashboard}
            />
          }
        >
          <LayoutDashboard />
          <Word>Dashboard</Word>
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
