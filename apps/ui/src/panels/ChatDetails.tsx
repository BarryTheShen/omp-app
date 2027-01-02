import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { ChevronLeft, Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ChatController, ChatTarget } from "../chat/controller";
import { useLacks } from "../chat/useLacks";
import { showPanel, usePanelState } from "./panel-state";
import { BAR_PANELS, panelOf, panelsOf } from "./registry";

/** One of the bar's five: its sign over its word, at least 49 px tall. */
const TAB =
  "flex min-h-[49px] min-w-0 flex-col items-center justify-center gap-0.5 text-[10px] text-t3 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-selected:font-medium aria-selected:text-accent-ink data-on:font-medium data-on:text-accent-ink";

/**
 * A phone's details of the chat it shows, as a screen of their own in the chat's place: the side panel's panels, the
 * first four in a bar at its foot and the rest under More, as in the iPhone app, and ‹ back to the chat. The chat's top
 * bar opens it, as do the side panel's key and the palette. On a computer the same panels stand beside it (`SidePanel`).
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
  const lacks = useLacks(chat);
  const panels = panelsOf(lacks);
  const chosen = panelOf(panel, lacks);
  if (chosen === undefined) return null;
  const inMore = panels.indexOf(chosen) >= BAR_PANELS;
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
          {chosen.title}
        </h1>
        {/* As wide as the back button, so the title sits in the middle. */}
        <span aria-hidden="true" className="w-[4.5rem] shrink-0" />
      </header>
      <div role="tabpanel" aria-label={chosen.title} className="min-h-0 flex-1 overflow-y-auto">
        {chosen.render({ client, folder, chat, openGoal, openChat })}
      </div>
      {/* While a Workbench thread is open, the tabs step aside, so the thread has the room (#147); ← Threads brings them
          back. */}
      <div className="grid shrink-0 grid-cols-5 border-t border-l2 group-has-[[data-wb-thread]]/details:hidden">
        <div role="tablist" aria-label="Details" className="col-span-4 grid grid-cols-subgrid">
          {panels.slice(0, BAR_PANELS).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === chosen.id}
              className={TAB}
              onClick={() => showPanel(item.id)}
            >
              <item.icon className="size-5" />
              {item.title}
            </button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<button type="button" className={TAB} data-on={inMore || undefined} />}
          >
            <Ellipsis className="size-5" />
            More
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="min-w-52">
            {panels.slice(BAR_PANELS).map((item) => (
              <DropdownMenuItem
                key={item.id}
                className="h-11"
                aria-current={item.id === chosen.id ? "true" : undefined}
                onClick={() => showPanel(item.id)}
              >
                <item.icon />
                {item.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </section>
  );
}
