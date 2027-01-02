import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import {
  AlarmClock,
  Bot,
  ChevronDown,
  Lightbulb,
  Megaphone,
  MessageSquare,
  PencilLine,
  Pin,
  PinOff,
  Trash2,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { firstPromptOf } from "../chat/firstPrompts";
import { useSavedTitle } from "../chat/savedTitles";
import { GoOnItems } from "../goOn/GoOnDialog";
import { goOn } from "../goOn/goOn";
import {
  allowToAll,
  hasPersistentChats,
  PERSISTENT,
  setPersistent,
  takeRequests,
  usePersistentChats,
} from "../standing/persistentChats";
import { hasToAll } from "../standing/useToAll";
import { hasWakeUps } from "../wakeUps/useWakeUps";
import { WakeUpsDialog } from "../wakeUps/WakeUps";
import { WAKE_UPS } from "../wakeUps/words";
import { titleOf } from "./title";
import { type ChatList, searchableChats } from "./useChatList";

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The name of the chat shown: a saved chat's name as the list has it (an older chat opened from a search too), else the
 * name its window read from its file (an older chat reopened after a reload), a chat's first message while its first
 * reply runs (it has no file to name it yet), else "New chat".
 */
function shownTitle(list: ChatList, focused: ThreadId | null, named: string | undefined): string {
  if (focused === null) return "New chat";
  const saved = searchableChats(list).find((session) => session.id === focused);
  return saved !== undefined ? titleOf(saved) : (named ?? firstPromptOf(focused) ?? "New chat");
}

/**
 * The phone's top bar's name for the chat shown, the page's heading. A saved chat's name opens a menu with what holding
 * its row in the list offers (Pin or Unpin, Move to Agents or back, Rename, Delete), so those are within reach without that
 * hold.
 */
export function TitleMenu({
  client,
  list,
  focused,
  onDelete,
}: {
  readonly client: AppClient;
  readonly list: ChatList;
  readonly focused: ThreadId | null;
  /** The chat is being deleted: a page that shows it moves on at the press; returns the undo. */
  readonly onDelete: (id: ThreadId) => () => void;
}): ReactNode {
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [waking, setWaking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const title = shownTitle(list, focused, useSavedTitle(focused));
  const agents = usePersistentChats(client);
  const agent = agents.chats.find(({ chat }) => chat === focused);
  const persistent = agent !== undefined;
  const saved =
    focused === null
      ? undefined
      : (searchableChats(list).find((session) => session.id === focused) ??
        // A persistent agent of another folder.
        agent?.session);
  if (saved === undefined || saved === null) {
    return (
      <h1 className="min-w-0 flex-1 truncate text-center text-sm font-medium text-t1">{title}</h1>
    );
  }
  const pinned = list.pinned.has(saved.id);
  const failed = (what: string) => (failure: unknown) =>
    setProblem(`${what}: ${errorText(failure)}`);
  return (
    <>
      <h1 className="flex min-w-0 flex-1 justify-center">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex min-h-11 max-w-full min-w-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-t1 outline-none hover:bg-l1 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-l2">
            <span className="truncate">{title}</span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-t3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="w-56">
            {!persistent && (
              <DropdownMenuItem
                onClick={() => {
                  setProblem(null);
                  list.setPinned(saved.id, !pinned).catch(failed("Could not change the pin"));
                }}
              >
                {pinned ? <PinOff /> : <Pin />}
                {pinned ? "Unpin" : "Pin"}
              </DropdownMenuItem>
            )}
            {hasPersistentChats(client) && (
              <DropdownMenuItem
                onClick={() => {
                  setProblem(null);
                  setPersistent(client, saved.id, !persistent).catch(
                    failed("Could not move the chat"),
                  );
                }}
              >
                {persistent ? <MessageSquare /> : <Bot />}
                {persistent ? PERSISTENT.toChats : PERSISTENT.toAgents}
              </DropdownMenuItem>
            )}
            {persistent && hasToAll(client) && (
              <DropdownMenuCheckboxItem
                checked={agent.toAll}
                onCheckedChange={(may) => {
                  setProblem(null);
                  allowToAll(client, saved.id, may).catch(failed("Could not change the setting"));
                }}
              >
                <Megaphone />
                {PERSISTENT.mayToAll}
              </DropdownMenuCheckboxItem>
            )}
            {agent?.requests !== undefined && (
              <DropdownMenuCheckboxItem
                checked={agent.requests}
                onCheckedChange={(takes) => {
                  setProblem(null);
                  takeRequests(client, saved.id, takes).catch(
                    failed("Could not change the setting"),
                  );
                }}
              >
                <Lightbulb />
                {PERSISTENT.takesRequests}
              </DropdownMenuCheckboxItem>
            )}
            {hasWakeUps(client) && (
              <DropdownMenuItem onClick={() => setWaking(true)}>
                <AlarmClock />
                {WAKE_UPS.menu}
              </DropdownMenuItem>
            )}
            <GoOnItems
              programs={goOn(client).programs(saved.id)}
              onPick={(to) => goOn(client).ask(saved.id, title, to)}
            />
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <PencilLine />
              Rename…
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
              <Trash2 />
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </h1>
      {problem !== null && (
        <p
          role="alert"
          className="fixed top-[calc(var(--safe-top)+3rem)] right-[calc(var(--safe-right)+0.75rem)] left-[calc(var(--safe-left)+0.75rem)] z-50 flex items-center gap-2 rounded-lg border border-l2 bg-card px-3 py-2 text-xs text-bad-ink shadow-md"
        >
          <span className="min-w-0 flex-1">{problem}</span>
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            aria-label="Dismiss"
            onClick={() => setProblem(null)}
          >
            <X />
          </Button>
        </p>
      )}
      <WakeUpsDialog
        client={client}
        chat={saved.id}
        title={title}
        open={waking}
        onOpenChange={setWaking}
      />
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename this chat</DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
              setRenaming(false);
              if (name === "" || name === title) return;
              setProblem(null);
              list.rename(saved.id, name).catch(failed("Could not rename the chat"));
            }}
          >
            <Input name="name" aria-label="Chat title" defaultValue={title} autoFocus />
            <DialogFooter className="mt-4">
              <Button type="button" variant="ghost" onClick={() => setRenaming(false)}>
                Cancel
              </Button>
              <Button type="submit">Rename</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              “{title}” and its files are deleted permanently.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setDeleting(false);
                setProblem(null);
                const undo = onDelete(saved.id);
                list.remove(saved).catch((failure: unknown) => {
                  undo();
                  failed("Could not delete the chat")(failure);
                });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
