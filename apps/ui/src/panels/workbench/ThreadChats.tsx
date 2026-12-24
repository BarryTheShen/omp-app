import type { AppClient } from "@omp-app/client";
import {
  FolderPath,
  SessionFileStore,
  type ThreadId,
  WORK_THREAD_SHARES_MAX,
  type WorkThreadId,
  type WorkThreadList,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { Users, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { listArgs } from "../../sidebar/listArgs";
import { titleOf } from "../../sidebar/title";
import { type ChatToShare, chatName, chatsToShare } from "./shares";

/** How many of the folder's newest chats the choice offers, beside every chat with threads. */
const NEWEST = 50;

/**
 * The other chats that work in a thread, by name: a click opens the chat, ✕ takes it off the thread (never the one that
 * owns it). Seen from a chat it was shared with, that one stands here too, as "This chat". "Share" adds one: both chats
 * then post in the thread, and each hears what the other and you write there.
 */
export function ThreadChats({
  client,
  id,
  owner,
  here,
  shared,
  list,
  busy,
  run,
  onOpen,
}: {
  readonly client: AppClient;
  readonly id: WorkThreadId;
  readonly owner: ThreadId | null;
  /** The chat whose Workbench the thread is open in. */
  readonly here: ThreadId | null;
  /** The chats it is shared with, its owner aside. */
  readonly shared: readonly ThreadId[];
  readonly list: WorkThreadList | null;
  readonly busy: boolean;
  readonly run: (work: () => Promise<unknown>) => void;
  /** Opens a chat; none where no chat opens beside the thread. */
  readonly onOpen?: (chat: ThreadId) => void;
}): ReactNode {
  const share = (chat: ThreadId, on: boolean): void =>
    run(() => client.port(WorkThreadsPort).share({ id, chat, on }));
  const shown =
    owner !== null && shared.some((chat) => chat === here) ? [owner, ...shared] : shared;
  return (
    <ul aria-label="Shared with" className="flex min-w-0 flex-wrap items-center gap-1">
      {shown.map((chat) => {
        const itself = chat === here;
        const name = itself ? "This chat" : chatName(list, chat);
        const stop = `Stop sharing with ${itself ? "this chat" : name}`;
        return (
          <li
            key={chat}
            className={`inline-flex max-w-56 min-w-0 items-center gap-1 rounded-full bg-l2 py-0.5 pl-2 text-t2 ${chat === owner ? "pr-2" : "pr-0.5"}`}
          >
            <Users aria-hidden className="size-3 shrink-0" />
            <button
              type="button"
              title={itself ? "Shared with this chat" : `Open ${name}`}
              disabled={itself || onOpen === undefined}
              className="min-w-0 truncate rounded-sm enabled:hover:text-t1 enabled:hover:underline"
              onClick={() => onOpen?.(chat)}
            >
              {name}
            </button>
            {chat !== owner && (
              <button
                type="button"
                aria-label={stop}
                title={stop}
                disabled={busy}
                className="inline-flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-l3 hover:text-t1"
                onClick={() => share(chat, false)}
              >
                <X className="size-3" />
              </button>
            )}
          </li>
        );
      })}
      {shared.length < WORK_THREAD_SHARES_MAX && (
        <li>
          <ChatChoice
            client={client}
            list={list}
            owner={owner}
            without={shared}
            busy={busy}
            onPick={(chat) => share(chat, true)}
          />
        </li>
      )}
    </ul>
  );
}

/** The chats one more can be picked from: the newest of the owner's folder, then every other chat with threads. */
function ChatChoice({
  client,
  list,
  owner,
  without,
  busy,
  onPick,
}: {
  readonly client: AppClient;
  readonly list: WorkThreadList | null;
  readonly owner: ThreadId | null;
  readonly without: readonly ThreadId[];
  readonly busy: boolean;
  readonly onPick: (chat: ThreadId) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [newest, setNewest] = useState<readonly ChatToShare[] | null>(null);
  const folder = list?.chats?.find((chat) => chat.threadId === owner)?.folder ?? null;
  // Read as it opens: the list of chats is long, and most threads are never shared.
  useEffect(() => {
    if (!open) return;
    let live = true;
    const read = folder === null ? null : FolderPath.safeParse(folder);
    if (read?.success !== true) {
      setNewest([]);
      return;
    }
    client
      .port(SessionFileStore)
      .listSessions({ folder: read.data, limit: NEWEST, ...listArgs(client) })
      .then(({ sessions }) => {
        if (live) setNewest(sessions.map((one) => ({ id: one.id, name: titleOf(one) })));
      })
      // No list: the chats with threads are offered alone.
      .catch(() => {
        if (live) setNewest([]);
      });
    return () => {
      live = false;
    };
  }, [client, folder, open]);
  const chats = chatsToShare(newest ?? [], list, [...without, ...(owner === null ? [] : [owner])]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={busy}
        aria-label="Share with a chat"
        title="Share with a chat: both work in this thread"
        className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-t2 hover:bg-l2 hover:text-t1"
      >
        <Users className="size-3" />
        Share
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-1rem)] p-0">
        <Command>
          <CommandInput aria-label="Chat" placeholder="Share with a chat" />
          <CommandList>
            <CommandEmpty>
              {newest === null ? "Reading the chats…" : "No chat matches."}
            </CommandEmpty>
            {chats.length > 0 && (
              <CommandGroup>
                {chats.map((chat) => (
                  <CommandItem
                    key={chat.id}
                    value={`${chat.name} ${chat.id}`}
                    onSelect={() => {
                      setOpen(false);
                      onPick(chat.id);
                    }}
                  >
                    <span className="truncate">{chat.name}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
