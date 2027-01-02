import type { AppClient } from "@omp-app/client";
import type { ThreadId, WorkThreadId, WorkThreadSummary } from "@omp-app/contracts";
import { type KeyboardEvent, type ReactNode, useState, type WheelEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ChatTarget } from "../../chat/controller";
import { useStages } from "../../dashboard/useStages";
import { TabButton } from "../btw/BtwPanel";
import { useThreadEtas } from "./etas";
import { isStandIn } from "./outbox";
import { useQuestionTypes } from "./questionTypes";
import { emptyQuery, matchesQuery, parseQuery, useThreadSearch } from "./search";
import { chatName, isOf, sharedWith } from "./shares";
import {
  FILTERS,
  type Filter,
  filtered,
  leftOf,
  nested,
  stillFirst,
  subsOf,
  tabName,
  useEveryThread,
  useWorkThreadList,
} from "./threads";
import { rowEdits, ThreadRow, ThreadView } from "./WorkbenchPanel";
import { WorkbenchSearch } from "./WorkbenchSearch";

/** A chat's group in the list: its id, its name, and its threads in the list's order. */
interface ChatGroup {
  readonly threadId: ThreadId | null;
  readonly title: string;
  readonly threads: readonly WorkThreadSummary[];
}

/** A thread asked for elsewhere on the page, when, and the entry to open it at. */
export interface ThreadAsk {
  readonly id: string;
  readonly at: number;
  readonly entry?: string;
}

const ALL = "all";

/** Whether the wheel turns something in here, not the page that goes by under the pointer. */
function scrolls(event: WheelEvent<HTMLElement>): boolean {
  for (
    let at = event.target as Element | null;
    at !== null && at !== event.currentTarget;
    at = at.parentElement
  )
    if (at.scrollHeight > at.clientHeight && getComputedStyle(at).overflowY === "auto") return true;
  return false;
}

/** As tall in a wide page before it is drawn as after. */
export const WORKBENCH_HEIGHT = "@4xl:h-[min(46rem,calc(100dvh-6rem))]";

/**
 * Every chat's Workbench on the dashboard: on the left the threads of every chat, under each chat's name, with the
 * side panel's tabs and a chat to narrow it to; on the right the thread picked, as large as the page allows. A narrow
 * page shows one at a time: the list, then the thread with Threads to go back.
 */
export function DashboardWorkbench({
  client,
  onOpenChat,
  open = null,
}: {
  readonly client: AppClient;
  readonly onOpenChat?: (target: ChatTarget) => void;
  /** A thread to show, asked from elsewhere on the page (a briefing's link, a question's row): picked once per ask. */
  readonly open?: ThreadAsk | null;
}): ReactNode {
  const { list, missing, shares } = useWorkThreadList(client);
  const etas = useThreadEtas(client);
  const types = useQuestionTypes(client);
  const [filter, setFilter] = useState<Filter>("Open");
  const [chat, setChat] = useState<string>(ALL);
  const [picked, setPickedThread] = useState<WorkThreadId | null>(null);
  /** The ask that picked it: the thread opens at its entry, and anew for another one of the same thread. */
  const [by, setBy] = useState<ThreadAsk | null>(null);
  const setPicked = (thread: WorkThreadId | null, ask: ThreadAsk | null = null): void => {
    setPickedThread(thread);
    setBy(ask);
  };
  /** The thread shown while none is picked. */
  const [first, setFirst] = useState<WorkThreadId | null>(null);
  // Once per ask: an effect runs again when the page is shown again.
  const [taken, setTaken] = useState<typeof open>(null);
  if (taken !== open) {
    setTaken(open);
    if (open !== null) setPicked(open.id as WorkThreadId, open);
  }
  // The side panel's search (#146), over every chat's threads; the chat picker narrows them as before.
  const [searchText, setSearchText] = useState("");
  const query = parseQuery(searchText);
  const found = useThreadSearch(client, query.words);
  const searching = !emptyQuery(query);
  // The page's start list holds the open threads and the recent closed ones, and the others by id. The Closed tab, a
  // search and a thread closed long ago read every thread; read with the page, they held the rest of it up for 2 s.
  useEveryThread(
    client,
    filter === "Closed" ||
      searching ||
      (picked !== null && list !== null && !list.threads.some((thread) => thread.id === picked)),
  );
  // A row's pin, rename, kind or close that the server refused: said above the list until the next one.
  const [rowProblem, setRowProblem] = useState<string | null>(null);
  const [edits] = useState(() => rowEdits(client, setRowProblem));
  // The list with the page, the thread beside it a frame later: a long one is as much to draw as the list.
  const drawn = useStages(2);
  if (missing && list === null)
    return <p className="text-sm text-t3">This server does not support the Workbench yet.</p>;
  if (list === null) return <p className="text-sm text-t3">Loading the threads…</p>;

  const nameOf = (owner: ThreadId | null): string =>
    owner === null ? "No chat" : chatName(list, owner);
  const ofChat = list.threads.filter((thread) => chat === ALL || isOf(thread, chat, shares));
  const mine = ofChat.filter((thread) => matchesQuery(thread, query, found));
  const groups: ChatGroup[] = [];
  for (const thread of filtered(mine, filter)) {
    const group = groups.find((one) => one.threadId === thread.owner);
    if (group === undefined)
      groups.push({ threadId: thread.owner, title: nameOf(thread.owner), threads: [thread] });
    else (group.threads as WorkThreadSummary[]).push(thread);
  }
  const owners = [
    ...new Set(list.threads.flatMap((thread) => (thread.owner === null ? [] : [thread.owner]))),
  ];
  const shownPicked = picked !== null && list.threads.some((thread) => thread.id === picked);
  // A wide page never leaves its right half empty: without a pick it shows the list's first thread (one that waits on
  // you, if any), and goes on with it while it is there: every post by any chat can put another one first, and a reply
  // being written went with the thread it stood in. A narrow page shows the list until you pick one.
  const standing = stillFirst(first, groups);
  if (standing !== first) setFirst(standing);
  const reading = shownPicked ? picked : standing;
  /** Clicked, scrolled or typed in, the thread shown by itself is the one picked. */
  const take = (): void => {
    if (!shownPicked && reading !== null) setPicked(reading);
  };

  // A height of its own, as a window's: the list scrolls in its column and the thread in its own, so a thread's head
  // (Close) and its reply box are on screen together however long the thread or the list.
  return (
    <div
      data-tour="dashboard-workbench"
      className={`grid gap-3 @4xl:grid-cols-[minmax(16rem,1fr)_minmax(0,2fr)] ${WORKBENCH_HEIGHT}`}
    >
      <section
        // The room at its sides is for the focus rings, which the scrolling column cuts at its edge.
        className={`-mx-1 min-h-0 min-w-0 flex-col gap-2 px-1 @4xl:overflow-y-auto ${shownPicked ? "hidden @4xl:flex" : "flex"}`}
        aria-label="Threads of all chats"
      >
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Threads" className="row-scroll flex gap-1">
            {FILTERS.map((name) => (
              <TabButton key={name} selected={filter === name} onClick={() => setFilter(name)}>
                {tabName(
                  name,
                  mine,
                  searching ? 0 : leftOf(list, chat === ALL ? undefined : (chat as ThreadId)),
                )}
              </TabButton>
            ))}
          </div>
          <Select
            items={[
              { value: ALL, label: "All chats" },
              ...owners.map((owner) => ({ value: owner as string, label: nameOf(owner) })),
            ]}
            value={chat}
            onValueChange={(next) => {
              if (typeof next === "string") setChat(next);
            }}
          >
            {/* As wide as its column at most: a chat's name can be its whole first message. */}
            <SelectTrigger
              aria-label="Chat"
              size="sm"
              className="w-48 max-w-full min-w-0 justify-between dark:bg-transparent"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All chats</SelectItem>
              {owners.map((owner) => (
                <SelectItem key={owner} value={owner}>
                  {nameOf(owner)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <WorkbenchSearch text={searchText} onText={setSearchText} threads={ofChat} />
        {rowProblem !== null && (
          <p role="alert" className="px-1 text-xs text-bad-ink">
            {rowProblem}
          </p>
        )}
        {groups.length === 0 ? (
          <p className="px-1 py-2 text-sm text-t3">
            {searching
              ? `No matching ${filter === "Open" ? "open" : "closed"} threads.`
              : filter === "Open"
                ? "No open threads."
                : "No closed threads."}
          </p>
        ) : (
          groups.map((group) => (
            <section
              key={group.threadId ?? "none"}
              aria-label={`Threads of ${group.title}`}
              className="flex flex-col gap-1"
            >
              <div className="flex items-center gap-2 px-1">
                <h4 className="min-w-0 flex-1 truncate text-xs font-medium text-t2">
                  {group.title}
                </h4>
                {group.threadId !== null && onOpenChat !== undefined && (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="text-t3 hover:text-t1"
                    onClick={() =>
                      onOpenChat({
                        kind: "existing",
                        threadId: group.threadId as ThreadId,
                        sessionFile: null,
                      })
                    }
                  >
                    Open chat
                  </Button>
                )}
              </div>
              <ul className="flex flex-col gap-0.5">
                {nested(group.threads).map(({ thread, under }) => (
                  // The thread shown on the right is marked as a list marks where you are: a bar at its edge.
                  <li
                    key={thread.id}
                    aria-current={thread.id === reading ? "true" : undefined}
                    className={
                      thread.id === reading
                        ? "rounded-md bg-l2 shadow-[inset_2px_0_0_var(--color-primary)]"
                        : undefined
                    }
                  >
                    <ThreadRow
                      thread={thread}
                      under={under}
                      subs={subsOf(list.threads, thread.id)}
                      partOf={
                        list.threads.find((one) => one.id === (thread.parent ?? null))?.title ??
                        null
                      }
                      sharedWith={sharedWith(thread, shares, group.threadId).map((one) =>
                        chatName(list, one),
                      )}
                      etas={etas}
                      types={types}
                      onOpen={() => setPicked(thread.id)}
                      // The server cannot change one it does not have yet.
                      edits={isStandIn(thread.id) ? undefined : edits}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </section>
      <div
        className={`h-[min(46rem,calc(100dvh-6rem))] min-h-0 min-w-0 rounded-lg border border-l2 @4xl:h-full ${shownPicked ? "flex" : "hidden @4xl:flex"} flex-col`}
        onPointerDownCapture={take}
        onWheelCapture={(event) => {
          if (scrolls(event)) take();
        }}
        onKeyDownCapture={(event: KeyboardEvent) => {
          // A shortcut of the app is not about the thread.
          if (!event.ctrlKey && !event.metaKey && !event.altKey) take();
        }}
      >
        {drawn < 2 ? null : reading !== null ? (
          <ThreadView
            key={`${reading} ${by?.at ?? ""}`}
            client={client}
            id={reading}
            chat={null}
            at={by?.entry}
            {...(onOpenChat === undefined ? {} : { openChat: onOpenChat })}
            onBack={() => setPicked(null)}
            onOpenThread={(id, entry) =>
              setPicked(id, entry === undefined ? null : { id, entry, at: Date.now() })
            }
            listBeside
            glance={!shownPicked}
          />
        ) : (
          <p className="m-auto px-4 text-sm text-t3">Select a thread to read it here.</p>
        )}
      </div>
    </div>
  );
}
