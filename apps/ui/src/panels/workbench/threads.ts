import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  type ThreadId,
  type WorkThreadEntry,
  type WorkThreadId,
  type WorkThreadList,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ChatController } from "../../chat/controller";
import { renumberImageMarkers } from "../../chat/imageMarkers";
import { follow } from "../../follow";
import { clientTags, frameMarks, watchFrames } from "../../perf/frames";
import { useWaiting } from "../../questions/waiting";

/** Whether a thread waits on the person: it is open and holds a question with no answer. */
export const waitsOnYou = (thread: WorkThreadSummary): boolean =>
  thread.state === "open" && thread.unanswered > 0;

/** Whether a thread is open: work on it goes on; a closed one is done or dropped. */
export const isOpen = (thread: WorkThreadSummary): boolean => thread.state === "open";

/** Whether a chat or the app added something to a thread since the person last read it (on any device). */
export const isNew = (thread: WorkThreadSummary): boolean =>
  thread.heardAt != null && thread.heardAt > (thread.seenAt ?? 0);

/** How many of a chat's threads have something new for the person: Workbench's button lights up for them. */
export const newIn = (here: string | null, threads: readonly WorkThreadSummary[] | null): number =>
  here === null
    ? 0
    : (threads ?? []).filter((thread) => thread.owner === here && isNew(thread)).length;

/**
 * How a thread's mark (and Workbench's button) lights up, one meaning everywhere: `waits`, amber, something waits on you
 * (a question to answer); `news`, the accent, something new from its chat since you read it; `quiet`, nothing for you.
 * Waiting on you wins over news.
 */
export type Lit = "waits" | "news" | "quiet";

export const litOf = (waiting: boolean, fresh: boolean): Lit =>
  waiting ? "waits" : fresh ? "news" : "quiet";

/**
 * The text colour of something that lights up: amber or the accent, else its own colour (`quiet`, as `text-t3 …`). One
 * colour class each: two on one element would leave the winner to the stylesheet's order.
 */
export const litColor = (lit: Lit, quiet: string): string =>
  lit === "waits" ? "text-warn-ink" : lit === "news" ? "text-accent-ink" : quiet;

/**
 * What of a chat waits on you, as its Workbench counts it everywhere (the side panel's button, the phone's Details):
 * what stops the chat (omp's questions, a plan) and its threads that wait on you.
 */
export function useWorkbenchWaiting(
  chat: ChatController | null,
  threads: readonly WorkThreadSummary[] | null,
): number {
  const stops = useWaiting(chat);
  const here = chat?.threadId ?? null;
  if (here === null) return 0;
  return (
    stops + (threads ?? []).filter((thread) => thread.owner === here && waitsOnYou(thread)).length
  );
}

/** The list's tabs, as a repository's issues have them. */
export const FILTERS = ["Open", "Closed"] as const;
export type Filter = (typeof FILTERS)[number];

/**
 * The threads a tab shows: pinned ones first, the earliest pinned first; then, on the Open tab, those that wait on you,
 * then newest activity first (the server's order); on the Closed tab newest activity first.
 */
export function filtered(
  threads: readonly WorkThreadSummary[],
  filter: Filter,
): WorkThreadSummary[] {
  const tab =
    filter === "Closed" ? threads.filter((thread) => !isOpen(thread)) : threads.filter(isOpen);
  const pinned = tab
    .filter((thread) => thread.pinnedAt !== undefined)
    .sort((left, right) => (left.pinnedAt ?? 0) - (right.pinnedAt ?? 0));
  const rest = tab.filter((thread) => thread.pinnedAt === undefined);
  if (filter === "Closed") return [...pinned, ...rest];
  return [...pinned, ...rest.filter(waitsOnYou), ...rest.filter((thread) => !waitsOnYou(thread))];
}

/** A row of a list as shown: a thread, and whether it sits under its parent (a sub-thread, indented). */
export interface ListedThread {
  readonly thread: WorkThreadSummary;
  readonly under: boolean;
}

/**
 * A list (as `filtered` orders it) with each sub-thread right under its parent, as a repository lists sub-issues under
 * their issue, in the list's own order among them. A sub-thread whose parent is not in this list (a closed parent on the
 * Open tab) keeps its own place.
 */
export function nested(threads: readonly WorkThreadSummary[]): ListedThread[] {
  const shown = new Set<string>(threads.map((thread) => thread.id));
  const subs = new Map<string, WorkThreadSummary[]>();
  for (const thread of threads) {
    const parent = thread.parent ?? null;
    if (parent === null || !shown.has(parent)) continue;
    subs.set(parent, [...(subs.get(parent) ?? []), thread]);
  }
  const rows: ListedThread[] = [];
  for (const thread of threads) {
    const parent = thread.parent ?? null;
    if (parent !== null && shown.has(parent)) continue;
    rows.push({ thread, under: false });
    for (const sub of subs.get(thread.id) ?? []) rows.push({ thread: sub, under: true });
  }
  return rows;
}

/** A thread's sub-threads in the whole list, open or closed: how many there are and how many are closed. */
export function subsOf(
  threads: readonly WorkThreadSummary[],
  id: string,
): { readonly total: number; readonly closed: number } {
  const subs = threads.filter((thread) => thread.parent === id);
  return { total: subs.length, closed: subs.filter((thread) => !isOpen(thread)).length };
}

/**
 * A tab's name with its count: "Open 5", "Closed 3". `leftOut`: the closed threads a page's start list names only by id
 * (`leftOf`), counted on the Closed tab.
 */
export const tabName = (
  filter: Filter,
  threads: readonly WorkThreadSummary[],
  leftOut = 0,
): string => `${filter} ${filtered(threads, filter).length + (filter === "Closed" ? leftOut : 0)}`;

/** How many closed threads the list names only by id: one chat's (`owner`), or every chat's (undefined). */
export function leftOf(list: WorkThreadList, owner?: ThreadId | null): number {
  return (list.left ?? [])
    .filter((group) => owner === undefined || group.owner === owner)
    .reduce((sum, group) => sum + group.ids.length, 0);
}

const DAY_MONTH = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });

/** How long ago something moved, as a list row says it: "now", "5m", "3h", "2d", then the day ("Nov 3"). */
export function sinceText(at: number, now: number = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : DAY_MONTH.format(at);
}

/** The time, again each minute: rows that say how long ago something moved stay right while the list sits open. */
export function useMinute(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * What stays in a box once its text was sent: what was typed after it while it went (the box's text then starts with
 * what was sent), else the box as it is when it was changed meanwhile, else nothing. As the chat's own box: only
 * what was sent leaves it.
 */
export function afterSend(now: string, sent: string): string {
  if (now === sent) return "";
  return now.startsWith(sent) ? now.slice(sent.length).replace(/^\s+/, "") : now;
}

/** How long a title taken from a message may be. */
export const MESSAGE_TITLE_MAX = 80;

/**
 * A thread from what was typed in a Workbench's message box: its first line with words is the title (cut at a word,
 * with "…", when longer than 80 characters), and the text is the whole message when anything was cut, more lines follow
 * or it names pictures, else empty (the title says it all). A picture's marker (`[Image #1, 800x600]`) is left out of
 * the title and kept in the text, where the chat reads which picture is meant. Null for a message of nothing but spaces
 * and markers (the caller names a thread of pictures alone).
 */
export function threadFromMessage(
  message: string,
): { readonly title: string; readonly text: string } | null {
  const whole = message.trim();
  if (whole === "") return null;
  const first =
    renumberImageMarkers(whole, () => null)
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .find((line) => line !== "") ?? "";
  if (first === "") return null;
  let title = first;
  if (first.length > MESSAGE_TITLE_MAX) {
    const room = first.slice(0, MESSAGE_TITLE_MAX - 1);
    const space = room.lastIndexOf(" ");
    title = `${(space > MESSAGE_TITLE_MAX / 2 ? room.slice(0, space) : room).trimEnd()}…`;
  }
  return { title, text: title === whole ? "" : whole };
}

/** What a page knows of Workbench's list: null until first read; `missing` when the server has no Workbench. */
interface ListState {
  readonly list: WorkThreadList | null;
  readonly missing: boolean;
}

/** What the server says changed: a thread (with its summary as it is now, from a server that sends it), or the main chat. */
export interface ThreadChange {
  readonly id: WorkThreadId | null;
  readonly summary?: WorkThreadSummary;
}

/**
 * The list with a changed thread as the change has it, in the server's order (latest entry first); null when the list
 * must be read again instead: the main chat changed, the server sent no summary, or the thread's chat is one the list
 * does not name yet.
 */
export function withChange(list: WorkThreadList, change: ThreadChange): WorkThreadList | null {
  const summary = change.summary;
  if (change.id === null || summary === undefined) return null;
  const owner = summary.owner;
  if (owner !== null && !(list.chats ?? []).some((chat) => chat.threadId === owner)) return null;
  const threads = [...list.threads.filter((thread) => thread.id !== summary.id), summary].sort(
    (left, right) => right.updatedAt - left.updatedAt || (right.id < left.id ? -1 : 1),
  );
  // A thread named only by id (closed long ago) that moved is listed whole from now on.
  const left = list.left?.map((group) => ({
    ...group,
    ids: group.ids.filter((id) => id !== summary.id),
  }));
  return { ...list, threads, ...(left === undefined ? {} : { left }) };
}

/**
 * One connection's list, shared by every part of the page that shows it (the rail's count, the panel, the dashboard's
 * parts, the phone's Details button): read when the page starts following it and after an outage; a change moves it in
 * place from the thread's summary the server sends with it, and reads it again only when that cannot (`withChange`).
 * A change while a read runs asks for one more read after it, however many changes came; so a page sends at most one
 * list request at a time. Before this every change on any device read the whole list on every page.
 */
class SharedList {
  #state: ListState = { list: null, missing: false };
  readonly #listeners = new Set<() => void>();
  #reading = false;
  #again = false;
  #stop: (() => void) | null = null;
  /**
   * Every thread: a view that shows closed threads asked (`needAll`). Until then the list is a page's start list (open
   * threads, recent closed ones, the rest by id), and from then on whole, for as long as the page keeps the list.
   */
  #all = false;

  readonly client: AppClient;
  /** Only this chat's threads (the lite view's questions); null: every thread. */
  readonly owner: ThreadId | null;

  constructor(client: AppClient, owner: ThreadId | null = null) {
    this.client = client;
    this.owner = owner;
  }

  readonly getSnapshot = (): ListState => this.#state;

  /** A view shows closed threads: the list is read whole, once, and kept whole. */
  readonly needAll = (): void => {
    if (this.#all) return;
    this.#all = true;
    if (this.#stop !== null) this.#read();
  };

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#stop === null) {
      const stopChanged = follow(this.client.subscribe(WorkThreadsPort, "changed"), this.#heard);
      const stopOutage = this.client.onOutage(this.#read);
      this.#stop = () => {
        stopChanged();
        stopOutage();
      };
      this.#read();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return;
      // The last part that showed it went: the page stops following, and the next one reads the list afresh.
      this.#stop?.();
      this.#stop = null;
    };
  };

  readonly #heard = (change: ThreadChange): void => {
    const list = this.#state.list;
    const summary = change.summary;
    // One chat's list: another chat's thread is not in it, and one that moved to another chat leaves it, unread.
    if (this.owner !== null && summary !== undefined && summary.owner !== this.owner) {
      if (list !== null && list.threads.some((thread) => thread.id === summary.id))
        this.#set({
          list: { ...list, threads: list.threads.filter((thread) => thread.id !== summary.id) },
          missing: false,
        });
      return;
    }
    const moved = list === null || this.#reading ? null : withChange(list, change);
    if (moved === null) this.#read();
    else this.#set({ list: moved, missing: false });
  };

  readonly #read = (): void => {
    if (this.#reading) {
      this.#again = true;
      return;
    }
    this.#reading = true;
    this.client
      .port(WorkThreadsPort)
      .list({
        ...(this.owner === null ? {} : { owner: this.owner }),
        ...(this.#all ? {} : { closed: "recent" as const }),
      })
      .then(
        (list) => this.#set({ list, missing: false }),
        () => this.#set({ list: this.#state.list, missing: true }),
      )
      .finally(() => {
        this.#reading = false;
        if (!this.#again || this.#stop === null) return;
        this.#again = false;
        this.#read();
      });
  };

  #set(state: ListState): void {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}

const SHARED = new WeakMap<AppClient, Map<ThreadId | null, SharedList>>();
/** The page's one copy of the list for this connection, or of one chat's (exported for its test). */
export const sharedListOf = (client: AppClient, owner: ThreadId | null = null): SharedList => {
  let lists = SHARED.get(client);
  if (lists === undefined) {
    lists = new Map();
    SHARED.set(client, lists);
  }
  let shared = lists.get(owner);
  if (shared === undefined) {
    shared = new SharedList(client, owner);
    lists.set(owner, shared);
  }
  return shared;
};

const NO_LIST: ListState = { list: null, missing: false };
const noList = (): ListState => NO_LIST;
const followNothing = (): (() => void) => () => undefined;

/**
 * One chat's threads, kept current as `useWorkThreadList` keeps them all: the lite view's questions read only these
 * (every thread was a quarter of a lite panel's start on a slow link). No chat yet (a new one): none, nothing read.
 */
export function useChatThreadList(client: AppClient, owner: ThreadId | null): ListState {
  const shared = owner === null ? null : sharedListOf(client, owner);
  return useSyncExternalStore(shared?.subscribe ?? followNothing, shared?.getSnapshot ?? noList);
}

/**
 * Workbench's list, kept current from the server's `changed`, and read again after an outage; null until first read.
 * An older server has no Workbench: the list stays null and `missing` is true. Every part of a page shares one copy.
 */
export function useWorkThreadList(client: AppClient): ListState {
  const shared = sharedListOf(client);
  return useSyncExternalStore(shared.subscribe, shared.getSnapshot);
}

/**
 * A view that shows closed threads (a Closed tab, a search, an old thread) asks for every thread while `wanted`: the
 * page's start list holds only open and recent closed ones.
 */
export function useEveryThread(client: AppClient, wanted: boolean): void {
  useEffect(() => {
    if (wanted) sharedListOf(client).needAll();
  }, [client, wanted]);
}

/** A thread as its page shows it: its summary and every entry. */
export interface ThreadRead {
  readonly summary: WorkThreadSummary;
  readonly entries: readonly WorkThreadEntry[];
}

/**
 * What a thread's page shows after a change, without reading it again: the new summary over the entries it shows, when
 * no entry was added (reading it, a `seen`, adds none; everything else adds one). Null: read it.
 */
export function afterChange(shown: ThreadRead | null, change: ThreadChange): ThreadRead | null {
  const summary = change.summary;
  if (shown === null || summary === undefined || summary.entries !== shown.entries.length)
    return null;
  return { summary, entries: shown.entries };
}

/** How many threads a page keeps once read, the latest read kept longest. */
const KEPT_THREADS = 30;
const KEPT = new WeakMap<AppClient, Map<WorkThreadId, ThreadRead>>();

/** The threads this page read on a connection: one opened again shows at once, then is read afresh. */
function keptReads(client: AppClient): Map<WorkThreadId, ThreadRead> {
  let kept = KEPT.get(client);
  if (kept === undefined) {
    kept = new Map();
    KEPT.set(client, kept);
  }
  return kept;
}

/** The thread as this page last read it on this connection, or null: shown at once on opening, then read afresh. */
export function keptThreadRead(client: AppClient, id: WorkThreadId): ThreadRead | null {
  return keptReads(client).get(id) ?? null;
}

/** Keeps a thread's read for its next opening (the iPhone app's thread screen shares this). */
export function keepThreadRead(client: AppClient, id: WorkThreadId, read: ThreadRead | null): void {
  const kept = keptReads(client);
  kept.delete(id);
  if (read === null) return;
  kept.set(id, read);
  const oldest = kept.keys().next();
  if (kept.size > KEPT_THREADS && oldest.done !== true) kept.delete(oldest.value);
}

/** A Workbench step this page timed: `done` reports it with its numbers, `cancel` drops it (the step never ended). */
interface WorkbenchTrace {
  readonly done: (marks: Readonly<Record<string, number>>) => void;
  readonly cancel: () => void;
}

/**
 * Times a Workbench step on this page into the server's log, as a `trace` line of numbers only (`supported=` the step):
 * `total_ms` from its start to `done`, with the page's frames meanwhile (a long frame is the page busy: a step that
 * waited on it was slow without the server being so). `workbench-thread`: a thread opened, until its read is drawn;
 * `workbench-open`: a thread sent from a box, until the server opened it.
 */
export function traceWorkbench(
  client: AppClient,
  step: "workbench-thread" | "workbench-open",
): WorkbenchTrace {
  const started = performance.now();
  const frames = watchFrames();
  let ended = false;
  return {
    done: (marks) => {
      if (ended) return;
      ended = true;
      const stats = frames.stop();
      void client
        .port(AppPort)
        .reportClientTrace({
          marks: {
            ...marks,
            total_ms: Math.round(performance.now() - started),
            ...frameMarks(stats),
          },
          gaps: stats.longGaps.slice(0, 200),
          supported: [step, ...clientTags()],
        })
        .catch(() => undefined);
    },
    cancel: () => {
      if (ended) return;
      ended = true;
      frames.stop();
    },
  };
}

/**
 * One thread's timeline: shown at once when this page read it before (then read afresh), else null until read, or when
 * it is gone. A change reads it again only when entries were added (`afterChange`). The first read of each opening is
 * timed (`workbench-thread`: `read_ms` until the server answered, `total_ms` until it was drawn, `cached` when it
 * showed at once).
 */
export function useWorkThread(client: AppClient, id: WorkThreadId): ThreadRead | null {
  const [read, setRead] = useState<ThreadRead | null>(() => keptThreadRead(client, id));
  useEffect(() => {
    let active = true;
    let shown = keptThreadRead(client, id);
    setRead(shown);
    const show = (next: ThreadRead | null): void => {
      if (!active) return;
      shown = next;
      keepThreadRead(client, id, next);
      setRead(next);
    };
    const trace = traceWorkbench(client, "workbench-thread");
    const cached = shown === null ? 0 : 1;
    let timed = false;
    const started = performance.now();
    const load = (): void => {
      client
        .port(WorkThreadsPort)
        .read({ id })
        .then(
          (thread) => {
            show(thread);
            if (timed) return;
            timed = true;
            const readMs = Math.round(performance.now() - started);
            requestAnimationFrame(() =>
              trace.done({ read_ms: readMs, cached, entries: thread.entries.length }),
            );
          },
          () => show(null),
        );
    };
    load();
    const stopChanged = follow(client.subscribe(WorkThreadsPort, "changed"), (change) => {
      if (change.id !== id) return;
      const moved = afterChange(shown, change);
      if (moved === null) load();
      else show(moved);
    });
    const stopOutage = client.onOutage(load);
    return () => {
      active = false;
      trace.cancel();
      stopChanged();
      stopOutage();
    };
  }, [client, id]);
  return read;
}
