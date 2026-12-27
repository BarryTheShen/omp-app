import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { cn } from "cn";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ChatController, ChatTarget } from "../chat/controller";
import { useLacks } from "../chat/useLacks";
import { useSidewaysRow } from "../sidewaysRow";
import { showPanel, usePanelState } from "./panel-state";
import { panelOf, panelsOf } from "./registry";

/**
 * A phone's details of the chat it shows, as a screen of their own in the chat's place: the side panel's panels (usage,
 * agents, progress, jobs, side questions) with their names on 44 px tabs, and ‹ back to the chat. The chat's top bar
 * opens it, as do the side panel's key and the palette. On a computer the same panels stand beside it (`SidePanel`).
 */
export function ChatDetails({
  client,
  folder,
  chat,
  openGoal,
  openChat,
  onBack,
}: {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly chat: ChatController | null;
  /** Opens the goal dialog for a chat. */
  readonly openGoal: (chat: ChatController) => void;
  /** Opens a chat in the details' place. */
  readonly openChat: (target: ChatTarget) => void;
  readonly onBack: () => void;
}): ReactNode {
  const { panel } = usePanelState();
  const tabRow = useSidewaysRow(panel);
  const lacks = useLacks(chat);
  const chosen = panelOf(panel, lacks);
  if (chosen === undefined) return null;
  return (
    <section
      aria-label="Chat details"
      data-tour="side-panel"
      className="group/details flex min-h-0 flex-1 flex-col bg-panel"
    >
      <header className="flex h-11 shrink-0 items-center gap-1 px-1">
        <Button variant="ghost" size="sm" className="h-11 shrink-0 text-t2" onClick={onBack}>
          <ChevronLeft />
          Chat
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-center text-sm font-semibold text-t1">
          Details
        </h1>
        {/* As wide as the back button, so the title sits in the middle. */}
        <span aria-hidden="true" className="w-[4.5rem] shrink-0" />
      </header>
      <div
        ref={tabRow}
        role="tablist"
        aria-label="Details"
        // While a Workbench thread is open, its tabs step aside, so the thread has the room (#147); ← Threads brings
        // them back.
        className="row-scroll flex shrink-0 gap-1 border-b border-l2 px-2 pb-2 group-has-[[data-wb-thread]]/details:hidden"
      >
        {panelsOf(lacks).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === chosen.id}
            className={cn(
              "flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
              item.id === chosen.id ? "bg-l2 font-medium text-t1" : "text-t2",
            )}
            onClick={() => showPanel(item.id)}
          >
            <item.icon className="size-4" />
            {item.title}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={chosen.title} className="min-h-0 flex-1 overflow-y-auto">
        {chosen.render({ client, folder, chat, openGoal, openChat })}
      </div>
    </section>
  );
}
