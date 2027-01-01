import { Info, ListChecks } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { agentRuns } from "../agents/agentOrder";
import { agentsSaid } from "../agents/agentsSaid";
import { litColor, litOf } from "../panels/workbench/threads";
import { currentTask, finished, type TodoPhases } from "../todos/progress";
import { useNamedTodos } from "../todos/useNamedTodos";
import type { ChatController } from "./controller";

type Snapshot = ReturnType<ChatController["store"]["getSnapshot"]>;

const NO_TODOS: TodoPhases = [];
const NO_CHAT = {
  subscribe: () => () => {},
  getSnapshot: (): Snapshot | null => null,
};

/**
 * The phone's top bar opens the chat's details (#2837). While omp keeps a todo list or the chat has agents, the button
 * says how far the list got and how many agents there are, in place of ⓘ, and opens the details at Progress (at Subagents
 * when there is no list): the pills that took a row of their own above the message box live here instead.
 */
export function PhoneDetailsButton({
  chat,
  waiting,
  fresh,
  onOpen,
}: {
  readonly chat: ChatController | null;
  /** What of the chat waits on you (its Workbench's count, as the side panel's button shows it on a computer). */
  readonly waiting: number;
  /** Its Workbench threads with something new since you read them: the button lights up in the accent for them. */
  readonly fresh: number;
  /** Opens the chat's details at `panel`, or at the panel shown last (`null`). */
  readonly onOpen: (panel: "progress" | "agents" | "workbench" | null) => void;
}): ReactNode {
  const store = chat?.store ?? NO_CHAT;
  const snapshot = useSyncExternalStore<Snapshot | null>(store.subscribe, store.getSnapshot);
  const phases = useNamedTodos(snapshot?.todos ?? NO_TODOS);
  const tasks = phases.flatMap((phase) => phase.tasks);
  const agents = snapshot?.agents ?? [];
  const agentsTotal = agents.length + (snapshot?.agentsUnread ?? 0);
  const running = agents.filter(agentRuns).length;
  // Something waits on you: the button lights up amber and carries its count, as the side panel's Workbench button does,
  // and opens there; a thread with news only, it lights up in the accent.
  const lit = litOf(waiting > 0, fresh > 0);
  const badge =
    waiting > 0 ? (
      <span
        aria-hidden="true"
        className="absolute top-0.5 right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground"
      >
        {waiting}
      </span>
    ) : null;
  const waits =
    waiting > 0 ? `${waiting} waiting for you. ` : fresh > 0 ? `${fresh} with updates. ` : "";
  const workbench = waiting > 0 || fresh > 0;
  if (tasks.length === 0 && agents.length === 0)
    return (
      <Button
        variant="ghost"
        size="icon"
        className={`relative size-11 shrink-0 ${litColor(lit, "text-t2")}`}
        data-lit={lit}
        aria-label={`${waits}Details`}
        data-tour="chat-details-button"
        onClick={() => onOpen(workbench ? "workbench" : null)}
      >
        <Info />
        {badge}
      </Button>
    );
  const done = tasks.filter(finished).length;
  const now = currentTask(phases);
  const said = [
    tasks.length > 0
      ? `Todos: ${done} of ${tasks.length} done${now === null ? "" : `, now: ${now.content}`}`
      : null,
    agents.length > 0 ? agentsSaid(running, agentsTotal) : null,
  ]
    .filter((part) => part !== null)
    .join("; ");
  return (
    <Button
      variant="ghost"
      className={`relative h-11 shrink-0 gap-2 px-2 text-xs tabular-nums ${litColor(lit, "text-t2")}`}
      data-lit={lit}
      aria-label={`${waits}${said}. Details`}
      data-tour="chat-details-button"
      onClick={() => onOpen(workbench ? "workbench" : tasks.length > 0 ? "progress" : "agents")}
    >
      {tasks.length > 0 && (
        <span data-tour="todos" className="flex items-center gap-1">
          <ListChecks className="size-4" aria-hidden />
          {done}/{tasks.length}
        </span>
      )}
      {agents.length > 0 && (
        <span className="flex items-center gap-1">
          <span
            className={`size-1.5 rounded-full ${running > 0 ? "bg-live" : "bg-t3"}`}
            aria-hidden
          />
          {running > 0 ? running : agentsTotal}
        </span>
      )}
      {badge}
    </Button>
  );
}
