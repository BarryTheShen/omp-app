import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type ThreadId,
  WORK_THREAD_SHARES_SECTION,
  type WorkThreadEntry,
  type WorkThreadId,
  WorkThreadList,
  type WorkThreadQuestionTypes,
  type WorkThreadQuotes,
  WorkThreadShares,
  type WorkThreadSummary,
  WorkThreadsPort,
  withNamesAlone,
} from "@omp-app/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ChatController } from "../../chat/controller";
import { naming, noteNamed } from "../../chat/harness";
import { renumberImageMarkers } from "../../chat/imageMarkers";
import { day } from "../../clock";
import { afterOutage, follow, ReadAgain } from "../../follow";
import { checkedBy, lastSeen } from "../../lastSeen";
import { whenLinkQuiet, whenNoneWaits } from "../../linkQuiet";
import { clientTags, frameMarks, watchFrames } from "../../perf/frames";
import { useWaiting } from "../../questions/waiting";
import { asItCan } from "../../serverCan";
import { slowLink } from "../../slowLink";
import { followStatusSection } from "../../status/feed";
import { formBack, postBack, renameKept } from "./kept";
import { entryOf, isStandIn, messagesOnTheWay, Outbox, threadsOnTheWay } from "./outbox";
import { asksOf, type QuestionCounts, type ToAnswer } from "./questionTypes";
import { isOf, NO_SHARES } from "./shares";
import { editsOnTheWay, withEdits } from "./threadEdits";

/** Whether a thread waits on the person: it is open and holds a question with no answer. */
export const waitsOnYou = (thread: WorkThreadSummary): boolean =>
  thread.state === "open" && thread.unanswered > 0;

/** Whether a thread is open: work on it goes on; a closed one is done or dropped. */
export const isOpen = (thread: WorkThreadSummary): boolean => thread.state === "open";

/** Whether a chat or the app added something to a thread since the person last read it (on any device). */
export const isNew = (thread: WorkThreadSummary): boolean =>
  thread.heardAt != null && thread.heardAt > (thread.seenAt ?? 0);

/** How many of a chat's threads have something new for the person: Workbench's button lights up for them. */
export const newIn = (here: string | null, { list, shares }: ListState): number =>
  here === null
    ? 0
    : (list?.threads ?? []).filter((thread) => isOf(thread, here, shares) && isNew(thread)).length;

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

/** How many of a chat's threads hold something the person can answer (`useToAnswer`). */
export const waitsIn = (
  here: string | null,
  { list, shares }: ListState,
  toAnswer: ToAnswer,
): number =>
  here === null
    ? 0
    : (list?.threads ?? []).filter((thread) => isOf(thread, here, shares) && toAnswer(thread))
        .length;

/** How many questions of a chat's open threads wait, of each type; with null, of every chat's. */
export function asksIn(
  here: string | null,
  { list, shares }: ListState,
  types: WorkThreadQuestionTypes | null,
): QuestionCounts {
  const counts = { decide: 0, tell: 0, do: 0 };
  for (const thread of list?.threads ?? []) {
    if (!isOpen(thread) || (here !== null && !isOf(thread, here, shares))) continue;
    const asks = asksOf(thread, types);
    counts.decide += asks.decide;
    counts.tell += asks.tell;
    counts.do += asks.do;
  }
  return counts;
}

/**
 * What of a chat waits on you, as its Workbench counts it everywhere (the side panel's button, the phone's Details):
 * what stops the chat (omp's questions, a plan) and its threads with something to answer.
 */
export function useWorkbenchWaiting(
  chat: ChatController | null,
  threads: ListState,
  toAnswer: ToAnswer,
): number {
  const stops = useWaiting(chat);
  const here = chat?.threadId ?? null;
  return here === null ? 0 : stops + waitsIn(here, threads, toAnswer);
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

/** The thread a page shows by itself: the one it shows already while the list has it, else the list's first. */
export function stillFirst(
  shown: WorkThreadId | null,
  groups: readonly { readonly threads: readonly WorkThreadSummary[] }[],
): WorkThreadId | null {
  const listed = groups.some(({ threads }) => threads.some(({ id }) => id === shown));
  return listed ? shown : (groups[0]?.threads[0]?.id ?? null);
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

/** How long ago something moved, as a list row says it: "now", "5m", "3h", "2d", then the day ("Nov 3"). */
export function sinceText(at: number, now: number = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 7 ? `${days}d` : day(at, now);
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

/** How long a title taken from a message may be. */
export const MESSAGE_TITLE_MAX = 80;

/**
 * A thread from what was typed in a Workbench's message box: its first line with words is the title (cut at a word,
 * with "…", when longer than 80 characters), and the text is the whole message when anything was cut, more lines follow
 * or it names pictures or chats, else empty (the title says it all). A picture's marker (`[Image #1, 800x600]`) is left out of
 * the title and kept in the text, where the chat reads which picture is meant. Null for a message of nothing but spaces
 * and markers (the caller names a thread of pictures alone).
 */
export function threadFromMessage(
  message: string,
): { readonly title: string; readonly text: string } | null {
  const whole = message.trim();
  if (whole === "") return null;
  const first =
    withNamesAlone(renumberImageMarkers(whole, () => null))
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
export interface ListState {
  readonly list: WorkThreadList | null;
  readonly missing: boolean;
  /** Which chats share which threads; none on a server from before. */
  readonly shares: WorkThreadShares;
}

/** What the server says changed: a thread (with its summary as it is now, from a server that sends it), or the main chat. */
export interface ThreadChange {
  readonly id: WorkThreadId | null;
  readonly summary?: WorkThreadSummary;
  /** The entry the change added, from a server that sends it. */
  readonly entry?: WorkThreadEntry;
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
  return withThreads(list, [summary]);
}

/** The list with these threads as they are now, in the server's order: the latest entry first. */
function withThreads(list: WorkThreadList, moved: readonly WorkThreadSummary[]): WorkThreadList {
  const ids = new Set(moved.map((thread) => thread.id));
  const threads = [...list.threads.filter((thread) => !ids.has(thread.id)), ...moved].sort(
    (left, right) => right.updatedAt - left.updatedAt || (right.id < left.id ? -1 : 1),
  );
  // A thread named only by id (closed long ago) that moved is listed whole from now on.
  const left = list.left?.map((group) => ({
    ...group,
    ids: group.ids.filter((id) => !ids.has(id)),
  }));
  return { ...list, threads, ...(left === undefined ? {} : { left }) };
}

/** The list this page kept with what the server says changed since its stamp (an answer with `since: "found"`). */
export function withNews(list: WorkThreadList, news: WorkThreadList): WorkThreadList {
  const { threads, since: _since, ...rest } = news;
  return withThreads({ ...list, ...rest }, threads);
}

/** Workbench's list as this device showed it last: at once on a reload or a launch, while what changed is read. */
const keptList = lastSeen<WorkThreadList>("workbench.list", checkedBy(WorkThreadList));
/** Which chats shared which threads then: a shared thread stands in its place from the first picture on. */
const keptShares = lastSeen<WorkThreadShares>("workbench.shares", checkedBy(WorkThreadShares));
/** The newest closed threads a start's list names whole. */
const START_CLOSED = 60;

/**
 * The list as a page's start holds it (`closed: "recent"`): of one that names every thread whole, several times the
 * size, the older closed ones by their id and title alone.
 */
export function startList(list: WorkThreadList): WorkThreadList {
  if (list.left !== undefined) return list;
  const open = new Set(
    list.threads.flatMap((thread) =>
      thread.state === "closed"
        ? []
        : [thread.id, ...(thread.parent == null ? [] : [thread.parent])],
    ),
  );
  let closed = 0;
  const whole: WorkThreadSummary[] = [];
  const left = new Map<ThreadId | null, WorkThreadId[]>();
  const names: Record<string, string> = {};
  for (const thread of list.threads) {
    const near = open.has(thread.id) || (thread.parent != null && open.has(thread.parent));
    if (!near) closed += 1;
    if (near || closed <= START_CLOSED) {
      whole.push(thread);
      continue;
    }
    left.set(thread.owner, [...(left.get(thread.owner) ?? []), thread.id]);
    names[thread.id] = thread.title;
  }
  return {
    ...list,
    threads: whole,
    left: [...left].map(([owner, ids]) => ({ owner, ids })),
    names,
  };
}

/** A list that changes with every step of the agents is written at most this often. */
const KEEP_EVERY_MS = 10_000;

/**
 * A link whose first answers are waited for (a welcome over half a second, or slow by `slowLink`), or one not welcomed
 * yet (the phone's screens are up before it is): what a page can show without them waits until the chat's own are in.
 */
const farLink = (client: AppClient): boolean =>
  client.welcomeMs === undefined || client.welcomeMs > 500 || slowLink(client);

/** What a list hears of a thread: from the server's `changed`, or in the answer to what this page did to it. */
interface News {
  readonly change: ThreadChange;
  readonly isAnswer: boolean;
}

/**
 * One connection's list, shared by every part of the page that shows it (the rail's count, the panel, the dashboard's
 * parts, the phone's Details button): read when the page starts following it and after an outage; a change moves it in
 * place from the thread's summary the server sends with it, and reads it again only when that cannot (`withChange`).
 * A change while a read runs is made on what it brings as well; so a page sends at most one list request at a time.
 * Before this every change on any device read the whole list on every page.
 *
 * The device keeps the list (`keptList`): a start shows it at once and reads only what changed since (`since`), and on
 * a far link only once the chat's own messages are in. The whole list went ahead of them at every start and return: 28
 * KB, compressed, over a second on cross-border links (Dec 22).
 */
class SharedList {
  #state: Omit<ListState, "shares">;
  #shares: WorkThreadShares = keptShares.get() ?? NO_SHARES;
  /**
   * `#state` with what is still on its way to the server in it (new threads, `outbox.ts`; what was changed of one,
   * `threadEdits.ts`), and who shares which.
   */
  #shown: ListState;
  readonly #listeners = new Set<() => void>();
  #reading = false;
  #again = false;
  /**
   * What was heard since the read on its way was asked for. The server makes a list over a while (it reads the chats'
   * names), and one begun before a change comes after it: a thread just renamed had its old name again.
   */
  #news: News[] = [];
  #stop: (() => void) | null = null;
  /** Lets go of a read that waits for the link to go quiet (`#readSoon`). */
  #stopWait: (() => void) | undefined;
  readonly #later = new ReadAgain(() => this.#readSoon());
  #keeping: ReturnType<typeof setTimeout> | undefined;
  /** This page has written the list once. */
  #kept = false;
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
    // From the first drawing on: a thread's id in a chat's text stands there as its name, which may be a line longer.
    const kept = owner === null ? keptList.get() : undefined;
    noteNamed(kept?.chats ?? []);
    this.#state = { list: kept ?? null, missing: false };
    this.#shown = { ...this.#state, shares: this.#shares };
    outboxOf(client).subscribe(this.#show);
    editsOnTheWay(client).subscribe(this.#show);
  }

  readonly getSnapshot = (): ListState => this.#shown;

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
      const stopOutage = afterOutage(this.client, this.#readSoon);
      const stopShares = followStatusSection<unknown>(
        this.client,
        "threads",
        WORK_THREAD_SHARES_SECTION,
        undefined,
        ({ value, live }) => {
          if (live) this.#share(value);
        },
      );
      // A page that goes writes what it holds: the next one would begin with the list of up to ten seconds before, without
      // the thread just opened.
      const stopGoing = whenPageGoes(this.#keepNow);
      this.#stop = () => {
        stopChanged();
        stopOutage();
        stopShares();
        this.#stopWait?.();
        this.#stopWait = undefined;
        this.#later.over();
        stopGoing();
      };
      this.#readSoon();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return;
      // The last part that showed it went: the page stops following, and the next one reads the list afresh.
      this.#stop?.();
      this.#stop = null;
    };
  };

  /** Who shares which threads, as the server says it now; a chat the list cannot name yet has it read again. */
  #share(value: unknown): void {
    const read = WorkThreadShares.safeParse(value);
    const shares = read.success ? read.data : NO_SHARES;
    if (JSON.stringify(shares) === JSON.stringify(this.#shares)) return;
    this.#shares = shares;
    keptShares.set(shares);
    this.#show();
    const { list } = this.#state;
    const named = new Set<string>((list?.chats ?? []).map((chat) => chat.threadId));
    if (list !== null && Object.values(shares).some((one) => one.with.some((id) => !named.has(id))))
      this.#read();
  }

  /** `list` after one change; null when it has to be read again. */
  #after(list: WorkThreadList, { change, isAnswer }: News): WorkThreadList | null {
    const { summary } = change;
    const shown = list.threads.find((thread) => thread.id === summary?.id);
    // A thread only grows, and is read ever later: heard before its line dropped, a change is older than the list read
    // since.
    if (shown !== undefined && shown.entries >= (summary?.entries ?? 0) + (isAnswer ? 0 : 1))
      return list;
    if (shown?.entries === summary?.entries && (shown?.seenAt ?? 0) > (summary?.seenAt ?? 0))
      return list;
    // One chat's list: another chat's thread is not in it, and one that moved to another chat leaves it, unread.
    if (this.owner !== null && summary !== undefined && !isOf(summary, this.owner, this.#shares))
      return shown === undefined
        ? list
        : { ...list, threads: list.threads.filter((thread) => thread !== shown) };
    return withChange(list, change);
  }

  readonly #heard = (change: ThreadChange): void => this.#takes({ change, isAnswer: false });
  /**
   * The thread as the server answered for what this page did to it (`answered`), which its line may have dropped the news
   * of. A list that holds as many of its entries is as new or newer.
   */
  took(summary: WorkThreadSummary): void {
    this.#takes({ change: { id: summary.id, summary }, isAnswer: true });
  }
  #takes(news: News): void {
    const { list } = this.#state;
    if (this.#reading) this.#news.push(news);
    const moved = list === null ? null : this.#after(list, news);
    if (moved === null) {
      if (!this.#reading) this.#read();
    } else if (moved !== list) this.#set({ list: moved, missing: false });
  }

  /**
   * Reads the list at once, or, where one shows already and the link is far, once the chat's own reads are through. A page
   * starts before its link is up: how far that is shows with the welcome.
   */
  readonly #readSoon = (): void => {
    this.#stopWait?.();
    this.#stopWait = undefined;
    if (this.#state.list === null || !farLink(this.client)) {
      this.#read();
      return;
    }
    const stopQuiet = whenLinkQuiet(this.client, () => {
      this.#stopWait?.();
      this.#stopWait = undefined;
      this.#read();
    });
    const stopWelcome =
      this.client.welcomeMs !== undefined
        ? undefined
        : this.client.onConnectionState(({ state }) => {
            if (state === "open" && !farLink(this.client)) this.#readSoon();
          });
    this.#stopWait = () => {
      stopQuiet();
      stopWelcome?.();
    };
  };

  readonly #read = (): void => {
    if (this.#reading) {
      this.#again = true;
      return;
    }
    this.#reading = true;
    const held = this.#state.list;
    const wantsNames = (): boolean =>
      !this.#all && this.owner === null && this.client.hasCapability("host.thread-names");
    // Only what changed since the list held, unless every thread is wanted, or every name, and it has some only by id.
    const lacks =
      held?.left !== undefined && (this.#all || (wantsNames() && held.names === undefined));
    const since =
      this.owner !== null || !this.client.hasCapability("host.threads-since")
        ? undefined
        : lacks
          ? ""
          : (held?.stamp ?? "");
    asItCan(
      () => ({ ...(wantsNames() ? { names: true as const } : {}), ...naming(this.client) }),
      (as) =>
        this.client.port(WorkThreadsPort).list({
          ...(this.owner === null ? {} : { owner: this.owner }),
          ...(this.#all ? {} : { closed: "recent" as const }),
          ...(since === undefined ? {} : { since }),
          ...as,
        }),
    )
      .then(
        (read) => {
          noteNamed(read.chats ?? []);
          const shown = this.#state.list;
          let list = read.since === "found" && shown !== null ? withNews(shown, read) : read;
          for (const news of this.#news) {
            const moved = this.#after(list, news);
            if (moved === null) this.#again = true;
            else list = moved;
          }
          keepSummaries(this.client, list.threads);
          this.#later.over();
          this.#set({ list, missing: false });
        },
        () => {
          if (this.#news.length > 0) this.#again = true;
          this.#set({ list: this.#state.list, missing: true });
          if (this.#stop !== null) this.#later.failed();
        },
      )
      .finally(() => {
        this.#reading = false;
        this.#news = [];
        if (!this.#again || this.#stop === null) return;
        this.#again = false;
        this.#read();
      });
  };

  #set(state: Omit<ListState, "shares">): void {
    this.#state = state;
    this.#keep();
    this.#show();
  }

  readonly #show = (): void => {
    const { list, missing } = this.#state;
    const posts = outboxOf(this.client).getSnapshot();
    const edits = editsOnTheWay(this.client).getSnapshot();
    const going = list === null ? [] : threadsOnTheWay(posts, this.owner, list.threads);
    const shown =
      list === null || (going.length === 0 && edits.length === 0)
        ? list
        : {
            ...list,
            threads: [...going, ...list.threads.map((thread) => withEdits(thread, edits))],
          };
    const before = this.#shown;
    if (shown === before.list && missing === before.missing && this.#shares === before.shares)
      return;
    this.#shown = { list: shown, missing, shares: this.#shares };
    for (const listener of this.#listeners) listener();
  };

  /** Keeps the list for the next start: the first one at once, as the page may be loaded again any time. */
  #keep(): void {
    if (this.owner !== null || this.#keeping !== undefined) return;
    const { list } = this.#state;
    this.#keeping = setTimeout(this.#keepNow, this.#kept || list === null ? KEEP_EVERY_MS : 0);
  }

  readonly #keepNow = (): void => {
    if (this.#keeping === undefined) return;
    clearTimeout(this.#keeping);
    this.#keeping = undefined;
    const { list } = this.#state;
    if (list === null) return;
    this.#kept = true;
    keptList.set(startList(list));
  };
}

/** Runs `run` as the browser's page goes; the phone's app has none. Returns the stop. */
function whenPageGoes(run: () => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function")
    return () => undefined;
  window.addEventListener("pagehide", run);
  return () => window.removeEventListener("pagehide", run);
}

const OUTBOXES = new WeakMap<AppClient, Outbox>();
/** What this connection's Workbench has on its way to the server; what an earlier run left goes on by itself. */
export function outboxOf(client: AppClient): Outbox {
  let outbox = OUTBOXES.get(client);
  if (outbox === undefined) {
    outbox = new Outbox(client, {
      // The thread opened under its stand-in goes on as it was, with no read in between.
      opened: (summary, first, standIn) => {
        // Sent once more after a restart, it may have been read meanwhile, with what was added to it since.
        if (keptThreadRead(client, summary.id) === null)
          keepThreadRead(client, summary.id, { summary, entries: [first] });
        answered(client, summary);
        void renameKept(client, `reply:${standIn}`, `reply:${summary.id}`);
      },
      failed: (post) =>
        void (post.kind === "thread" && post.formKind !== undefined
          ? formBack(client, post.box, {
              title: post.title,
              kind: post.formKind,
              text: post.text,
            })
          : postBack(client, post)),
      held: (thread) => keptThreadRead(client, thread)?.entries ?? null,
    });
    OUTBOXES.set(client, outbox);
    void outbox.resume();
  }
  return outbox;
}

/** The thread's own id: `id`, or the one the server gave a thread that was on its way when it was opened. */
export function useRealThreadId(client: AppClient, id: WorkThreadId): WorkThreadId {
  const outbox = outboxOf(client);
  return useSyncExternalStore(outbox.subscribe, () => outbox.realId(id));
}

/** The thread as shown: `read`, what the server has of it, with what is still on its way there. */
export function useWithOnTheWay(
  client: AppClient,
  id: WorkThreadId,
  read: ThreadRead | null,
): ThreadRead | null {
  const outbox = outboxOf(client);
  const posts = useSyncExternalStore(outbox.subscribe, outbox.getSnapshot);
  const pressed = editsOnTheWay(client);
  const edits = useSyncExternalStore(pressed.subscribe, pressed.getSnapshot);
  // What the page holds is as new or newer: the chat's threads read ahead can be here before the open one has read again
  // what its line missed.
  const held = keptThreadRead(client, id);
  const newest =
    read === null || (held !== null && held.entries.length >= read.entries.length) ? held : read;
  return useMemo(() => {
    const opening = posts.find((post) => post.id === id);
    const shown =
      opening === undefined
        ? newest
        : {
            summary: threadsOnTheWay([opening], null, [])[0] as WorkThreadSummary,
            entries: [entryOf(opening)],
          };
    if (shown === null) return null;
    const summary = withEdits(shown.summary, edits);
    const going = messagesOnTheWay(posts, id, shown.entries);
    if (going.length === 0) return summary === shown.summary ? shown : { ...shown, summary };
    return { ...shown, summary, entries: [...shown.entries, ...going] };
  }, [posts, edits, id, newest]);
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

const NO_LIST: ListState = { list: null, missing: false, shares: NO_SHARES };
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

/** A thread as its page shows it: its summary and every entry, with the person's own words that stand under some. */
export interface ThreadRead {
  readonly summary: WorkThreadSummary;
  readonly entries: readonly WorkThreadEntry[];
  readonly quotes?: WorkThreadQuotes;
}

/**
 * What a thread's page shows after a change, without reading it again: the new summary over the entries it shows, when
 * no entry was added (reading it, a `seen`, adds none), or with the one entry the change carries appended. Null: read
 * it (an older server sends no entry; a change missed meanwhile leaves a gap).
 */
export function afterChange(shown: ThreadRead | null, change: ThreadChange): ThreadRead | null {
  const summary = change.summary;
  if (shown === null || summary === undefined) return null;
  if (summary.entries === shown.entries.length) return { ...shown, summary };
  const entry = change.entry;
  if (
    entry !== undefined &&
    summary.entries === shown.entries.length + 1 &&
    !shown.entries.some((each) => each.id === entry.id)
  )
    return { ...shown, summary, entries: [...shown.entries, entry] };
  return null;
}

/**
 * How many threads a page keeps once read, the latest read kept longest: a chat's open threads are read ahead (the
 * busiest chat had 20), with room for those opened from elsewhere.
 */
const KEPT_THREADS = 100;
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
  if (read === null) {
    freshReads(client).delete(id);
    return;
  }
  kept.set(id, read);
  OUTBOXES.get(client)?.holds(id, read.entries);
  const oldest = kept.keys().next();
  if (kept.size > KEPT_THREADS && oldest.done !== true) {
    kept.delete(oldest.value);
    freshReads(client).delete(oldest.value);
  }
}

/**
 * The threads kept here as the list has them now. One read ahead is sent again only when something was added to it, so
 * what another device read of it while this page's line was down was unread here, and it opened there.
 */
function keepSummaries(client: AppClient, threads: readonly WorkThreadSummary[]): void {
  const reads = keptReads(client);
  for (const summary of threads) {
    const read = reads.get(summary.id);
    if (read !== undefined && read.entries.length === summary.entries)
      reads.set(summary.id, { ...read, summary });
  }
}

/**
 * The server's answer to what the person did to a thread, for every list. Its `changed` is lost to a line that dropped
 * meanwhile, and the list read after that comes later than the press lets go: the old name stood there again.
 */
export function answered(client: AppClient, summary: WorkThreadSummary): void {
  for (const list of SHARED.get(client)?.values() ?? []) list.took(summary);
}

const FRESH = new WeakMap<AppClient, Set<WorkThreadId>>();
/**
 * The kept threads known to be current on this connection: read ahead or read since, and kept current from every change
 * since. One of these opens without asking the server. A lost link forgets them all: changes may have been missed.
 */
function freshReads(client: AppClient): Set<WorkThreadId> {
  let fresh = FRESH.get(client);
  if (fresh === undefined) {
    fresh = new Set();
    FRESH.set(client, fresh);
    client.onOutage(() => fresh?.clear());
  }
  return fresh;
}

/** Whether this page's kept read of the thread is current (`freshReads`). */
export function freshThreadRead(client: AppClient, id: WorkThreadId): boolean {
  return freshReads(client).has(id);
}

/**
 * Where a device keeps the threads it read ahead between launches (IndexedDB in a browser, files on the iPhone), so a
 * reload asks only for threads whose entries changed. Absent: kept for the page's life only.
 */
export interface ThreadKeep {
  readonly load: (owner: ThreadId) => Promise<readonly ThreadRead[]>;
  readonly save: (owner: ThreadId, reads: readonly ThreadRead[]) => void;
}
let threadKeep: ThreadKeep | null = null;
/** The device's way of keeping threads between launches (the app sets it at its start). */
export function setThreadKeep(keep: ThreadKeep | null): void {
  threadKeep = keep;
}

/** Where the threads opened here last are kept, whatever chat they are of, beside each chat's open ones. */
const OPENED = "opened" as ThreadId;
const OPENED_KEPT = 20;
/** A thread opened here, or changed while it is open, is written at most this often, and so are a chat's open ones. */
const KEEP_OPENED_MS = 2_000;
/** Each connection's reads of what the device kept, by chat. */
const LOADED = new WeakMap<AppClient, Map<ThreadId, Promise<void>>>();
/** The threads opened last, newest first: this page's, then those the device kept from before. */
const OPENED_HERE = new WeakMap<AppClient, { ids: readonly WorkThreadId[]; saving: boolean }>();

function openedHere(client: AppClient): { ids: readonly WorkThreadId[]; saving: boolean } {
  const opened = OPENED_HERE.get(client) ?? { ids: [], saving: false };
  OPENED_HERE.set(client, opened);
  return opened;
}

/**
 * Takes what the device kept of one chat's threads (or of those opened last) into this page, once per connection: they
 * open at once, also while the link is not up yet, or dead.
 */
export function loadKeptThreads(client: AppClient, owner: ThreadId = OPENED): Promise<void> {
  const loads = LOADED.get(client) ?? new Map<ThreadId, Promise<void>>();
  LOADED.set(client, loads);
  const known = loads.get(owner);
  if (known !== undefined) return known;
  const load = (async () => {
    const reads = (await threadKeep?.load(owner).catch(() => [])) ?? [];
    for (const read of reads)
      if (keptThreadRead(client, read.summary.id) === null)
        keepThreadRead(client, read.summary.id, read);
    if (owner !== OPENED) return;
    const opened = openedHere(client);
    opened.ids = [...new Set([...opened.ids, ...reads.map((read) => read.summary.id)])];
  })();
  loads.set(owner, load);
  return load;
}

/** Keeps a thread opened here on the device for the next launch. */
export function keepOpenedThread(client: AppClient, id: WorkThreadId): void {
  const opened = openedHere(client);
  opened.ids = [id, ...opened.ids.filter((other) => other !== id)];
  if (threadKeep === null || opened.saving) return;
  opened.saving = true;
  setTimeout(() => {
    opened.saving = false;
    void loadKeptThreads(client).then(() => {
      opened.ids = opened.ids.slice(0, OPENED_KEPT);
      threadKeep?.save(
        OPENED,
        opened.ids.flatMap((each) => keptThreadRead(client, each) ?? []),
      );
    });
  }, KEEP_OPENED_MS);
}

/** Each connection's preloaded chats, with what follows their changes. */
const PRELOADED = new WeakMap<AppClient, Map<ThreadId, Promise<void>>>();

/** About what one piece of the threads read ahead brings, before compression: half a second of a slow line. */
const AHEAD_PIECE = 16 * 1024;

/**
 * How many of a thread's entries are here as the server has them, for it to send only those after them: none of one
 * opened here, whose first entry is this page's own making until the thread is read once.
 */
const entriesHeld = ({ summary, entries }: ThreadRead): number =>
  entries[0]?.at === summary.createdAt ? entries.length : 0;

/** The person's words that stand under what was posted in one thread or in a chat's open ones; null when not told. */
const readQuotes = (
  client: AppClient,
  of: { readonly id: WorkThreadId } | { readonly owner: ThreadId },
): Promise<Readonly<Record<string, WorkThreadQuotes>> | null> =>
  client.hasCapability("host.quotes")
    ? client
        .port(WorkThreadsPort)
        .quotes(of)
        .then(
          ({ threads }) => threads,
          () => null,
        )
    : Promise.resolve(null);

/** A thread as the server has it now: only the entries this page does not hold yet come over the link. */
export async function readThread(client: AppClient, id: WorkThreadId): Promise<ThreadRead> {
  const kept = client.hasCapability("host.thread-tails") ? keptThreadRead(client, id) : null;
  const have = kept === null ? 0 : entriesHeld(kept);
  /** What the page held as the read's answer came. */
  let before: ThreadRead | null = null;
  const [{ summary, entries, from = 0 }, quoted] = await Promise.all([
    client
      .port(WorkThreadsPort)
      .read({ id, ...(have === 0 ? {} : { have }) })
      .finally(() => {
        before = keptThreadRead(client, id);
      }),
    readQuotes(client, { id }),
  ]);
  const now = keptThreadRead(client, id);
  const quotes = quoted === null ? now?.quotes : quoted[id];
  const read = from === 0 ? entries : [...(kept?.entries.slice(0, from) ?? []), ...entries];
  // A change that came while the words under the entries were still on their way is newer than the read: without it, what
  // was just posted went away again, until something else changed.
  const newest =
    now !== null && now !== before && now.entries.length >= read.length
      ? now
      : { summary, entries: read };
  return {
    summary: newest.summary,
    entries: newest.entries,
    ...(quotes === undefined ? {} : { quotes }),
  };
}

/** The kept reads of one chat's open threads (those shared with it too), as the device keeps them. */
function ownedReads(client: AppClient, owner: ThreadId): ThreadRead[] {
  const { shares } = sharedListOf(client).getSnapshot();
  return [...keptReads(client).values()].filter(
    (read) => isOf(read.summary, owner, shares) && read.summary.state !== "closed",
  );
}

/**
 * Reads one chat's open threads in full, once the chat is live, so that opening one waits for nothing (Dec 19): what the
 * device kept from earlier is shown at once and sent as `have`, so the server sends only threads that changed (the
 * busiest chat's 20 open threads: 134 KB compressed, ~6 s on a cross-border link). Then every change to them is applied
 * in place, the new entry with it. Once per chat and connection; a lost link reads again when it comes back. Each piece
 * is small and waits until nothing else is asked for (`whenNoneWaits`). An older server without `readOpen`: nothing is
 * read ahead.
 */
export function preloadOpenThreads(client: AppClient, owner: ThreadId): Promise<void> {
  let chats = PRELOADED.get(client);
  if (chats === undefined) {
    // Its outage reset is registered first, so a read again after a lost link starts from nothing fresh.
    freshReads(client);
    const started = new Map<ThreadId, Promise<void>>();
    chats = started;
    PRELOADED.set(client, started);
    /**
     * The chats whose threads are written in a moment: all of a chat's go in one file, half a megabyte for a busy one, which
     * the phone writes on the thread that also draws, and one post of an agent can be four changes.
     */
    const saving = new Set<ThreadId>();
    const save = (chat: ThreadId): void => {
      if (threadKeep === null || saving.has(chat)) return;
      saving.add(chat);
      setTimeout(() => {
        saving.delete(chat);
        threadKeep?.save(chat, ownedReads(client, chat));
      }, KEEP_OPENED_MS);
    };
    follow(client.subscribe(WorkThreadsPort, "changed"), (change) => {
      const { id, summary } = change;
      if (id === null || summary === undefined) return;
      const { shares } = sharedListOf(client).getSnapshot();
      const chats = [...started.keys()].filter((chat) => isOf(summary, chat, shares));
      if (chats.length === 0) return;
      const kept = keptThreadRead(client, id);
      // A thread new to this chat: its first entry is the whole thread.
      const next =
        kept === null
          ? change.entry !== undefined && summary.entries === 1
            ? { summary, entries: [change.entry] }
            : null
          : afterChange(kept, change);
      const keep = (read: ThreadRead): void => {
        keepThreadRead(client, id, read);
        for (const chat of chats) save(chat);
      };
      if (next === null) {
        if (kept === null) return;
        freshReads(client).delete(id);
        // The person's words stand under what was added, and come with a read: made now, so that it opens with them.
        if (client.hasCapability("host.quotes"))
          void whenNoneWaits(client)
            .then(() => readThread(client, id))
            .then((read) => {
              keep(read);
              freshReads(client).add(id);
            })
            .catch(() => undefined);
        return;
      }
      keep(next);
      if (kept === null || freshReads(client).has(id)) freshReads(client).add(id);
    });
    client.onOutage(() => started.clear());
  }
  const running = chats.get(owner);
  if (running !== undefined) return running;
  const reading = (async () => {
    await loadKeptThreads(client, owner);
    const have: Record<string, number> = Object.fromEntries(
      ownedReads(client, owner).map((read) => [read.summary.id, entriesHeld(read)]),
    );
    // In pieces, each asked for once the last came: the chat's own requests go between them. A thread longer than one
    // piece is kept once all of it is here.
    const tails = client.hasCapability("host.thread-tails");
    const begun = new Map<WorkThreadId, readonly WorkThreadEntry[]>();
    for (let more = true; more; ) {
      await whenNoneWaits(client);
      const piece = await client
        .port(WorkThreadsPort)
        .readOpen({ owner, have, ...(tails ? { tails, piece: AHEAD_PIECE } : {}) });
      for (const { summary, entries: rest, from = 0 } of piece.threads) {
        const { id } = summary;
        const held = begun.get(id) ?? keptThreadRead(client, id)?.entries ?? [];
        const entries = from === 0 ? rest : [...held.slice(0, from), ...rest];
        begun.set(id, entries);
        if (entries.length >= summary.entries)
          keepThreadRead(client, id, { ...keptThreadRead(client, id), summary, entries });
        have[id] = entries.length;
      }
      more = piece.more === true && piece.threads.length > 0;
    }
    const quoted = await readQuotes(client, { owner });
    for (const read of quoted === null ? [] : ownedReads(client, owner)) {
      const quotes = quoted?.[read.summary.id];
      if (quotes !== undefined)
        keepThreadRead(client, read.summary.id, { ...read, quotes: { ...read.quotes, ...quotes } });
    }
    // Those not sent are current as kept; their summaries come with the list.
    for (const read of ownedReads(client, owner)) freshReads(client).add(read.summary.id);
    threadKeep?.save(owner, ownedReads(client, owner));
  })().catch(() => {
    chats?.delete(owner);
  });
  chats.set(owner, reading);
  return reading;
}

/**
 * Reads the chat's open threads ahead (`preloadOpenThreads`) once the chat is live: its own window and setup go first on
 * the link, the threads right after. Those the device kept are there from the start, whatever the link does.
 */
export function usePreloadThreads(client: AppClient, chat: ChatController | null): void {
  const named = useSyncExternalStore(
    chat?.store.subscribe ?? followNothing,
    () => chat?.threadId ?? null,
  );
  useEffect(() => {
    void loadKeptThreads(client);
    if (named !== null) void loadKeptThreads(client, named);
  }, [client, named]);
  const live = useSyncExternalStore(
    chat?.store.subscribe ?? followNothing,
    () => chat?.store.getSnapshot().phase === "live",
  );
  const owner = live ? (chat?.threadId ?? null) : null;
  useEffect(() => {
    if (owner === null) return;
    void preloadOpenThreads(client, owner);
    // A link that came back reads again (its changes may have been missed).
    return afterOutage(client, () => void preloadOpenThreads(client, owner));
  }, [client, owner]);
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
      client.noteTrace({
        marks: {
          ...marks,
          total_ms: Math.round(performance.now() - started),
          ...frameMarks(stats),
        },
        gaps: stats.longGaps.slice(0, 200),
        supported: [step, ...clientTags()],
      });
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
    // On its way itself: the server knows nothing of it yet.
    if (isStandIn(id)) return;
    const show = (next: ThreadRead | null): void => {
      if (!active) return;
      shown = next;
      keepThreadRead(client, id, next);
      setRead(next);
      if (next !== null) keepOpenedThread(client, id);
    };
    // Opened before the page had what the device kept of it (a reload with the thread open).
    if (shown === null)
      void loadKeptThreads(client).then(() => {
        const kept = keptThreadRead(client, id);
        if (active && shown === null && kept !== null) {
          shown = kept;
          setRead(kept);
        }
      });
    else keepOpenedThread(client, id);
    const trace = traceWorkbench(client, "workbench-thread");
    const cached = shown === null ? 0 : 1;
    let timed = false;
    const started = performance.now();
    const load = (): void => {
      readThread(client, id).then(
        (thread) => {
          show(thread);
          if (timed) return;
          timed = true;
          const readMs = Math.round(performance.now() - started);
          requestAnimationFrame(() =>
            trace.done({ read_ms: readMs, cached, entries: thread.entries.length }),
          );
        },
        (failure: unknown) => {
          // Gone from the server. Any other failure says nothing about what is shown.
          if (failure instanceof AppFailure && failure.appError.code === "not_found") show(null);
        },
      );
    };
    // A thread read ahead and kept current opens as it is: no read over the link.
    if (shown !== null && freshThreadRead(client, id)) {
      timed = true;
      requestAnimationFrame(() =>
        trace.done({ read_ms: 0, cached: 2, entries: shown?.entries.length ?? 0 }),
      );
    } else load();
    const stopChanged = follow(client.subscribe(WorkThreadsPort, "changed"), (change) => {
      if (change.id !== id) return;
      // On what the page holds by now: read ahead, the preload's own follower has made this change already, which then adds
      // nothing. And a list read since gives it a newer summary, without what is added now.
      const moved = afterChange(keptThreadRead(client, id) ?? shown, change);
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
  return useWithOnTheWay(client, id, read);
}
