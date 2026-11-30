import type { AppClient } from "@omp-app/client";
import {
  type WorkThreadEntry,
  type WorkThreadId,
  type WorkThreadList,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ChatController } from "../../chat/controller";
import { follow } from "../../follow";
import { useWaiting } from "../../questions/waiting";

/** Whether a thread waits on the person: it is open and holds a question with no answer. */
export const waitsOnYou = (thread: WorkThreadSummary): boolean =>
  thread.state === "open" && thread.unanswered > 0;

/** Whether a thread is open: work on it goes on; a closed one is done or dropped. */
export const isOpen = (thread: WorkThreadSummary): boolean => thread.state === "open";

/** Whether a chat or the app added something to a thread since the person last read it (on any device). */
export const isNew = (thread: WorkThreadSummary): boolean =>
  thread.heardAt != null && thread.heardAt > (thread.seenAt ?? 0);

/** How many of a chat's threads have something new for the person: the dot on Workbench's button. */
export const newIn = (here: string | null, threads: readonly WorkThreadSummary[] | null): number =>
  here === null
    ? 0
    : (threads ?? []).filter((thread) => thread.owner === here && isNew(thread)).length;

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
 * The threads a tab shows: open ones with those that wait on you first, then newest activity first; closed ones newest
 * activity first.
 */
export function filtered(
  threads: readonly WorkThreadSummary[],
  filter: Filter,
): WorkThreadSummary[] {
  if (filter === "Closed") return threads.filter((thread) => !isOpen(thread));
  const open = threads.filter(isOpen);
  return [...open.filter(waitsOnYou), ...open.filter((thread) => !waitsOnYou(thread))];
}

/** A tab's name with its count: "Open 5", "Closed 3". */
export const tabName = (filter: Filter, threads: readonly WorkThreadSummary[]): string =>
  `${filter} ${filtered(threads, filter).length}`;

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
 * A thread from what was typed in a Workbench's message box: its first line is the title (cut at a word, with "…",
 * when longer than 80 characters), and the text is the whole message when anything was cut or more lines follow, else
 * empty (the title says it all). Null for a message of nothing but spaces.
 */
export function threadFromMessage(
  message: string,
): { readonly title: string; readonly text: string } | null {
  const whole = message.trim();
  if (whole === "") return null;
  const first = (whole.split("\n")[0] ?? "").trim();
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

/**
 * One connection's list, shared by every part of the page that shows it (the rail's count, the panel, the dashboard's
 * parts, the phone's Details button): read once per change, not once per part. A change while a read runs asks for one
 * more read after it, however many changes came (an answer posts several entries at once); so a page sends at most one
 * list request at a time. Before this each part read the list on every change, and a page sent a dozen at once.
 */
class SharedList {
  #state: ListState = { list: null, missing: false };
  readonly #listeners = new Set<() => void>();
  #reading = false;
  #again = false;
  #stop: (() => void) | null = null;

  readonly client: AppClient;

  constructor(client: AppClient) {
    this.client = client;
  }

  readonly getSnapshot = (): ListState => this.#state;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#stop === null) {
      const stopChanged = follow(this.client.subscribe(WorkThreadsPort, "changed"), this.#read);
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

  readonly #read = (): void => {
    if (this.#reading) {
      this.#again = true;
      return;
    }
    this.#reading = true;
    this.client
      .port(WorkThreadsPort)
      .list({})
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

const SHARED = new WeakMap<AppClient, SharedList>();
/** The page's one copy of the list for this connection (exported for its test). */
export const sharedListOf = (client: AppClient): SharedList => {
  let shared = SHARED.get(client);
  if (shared === undefined) {
    shared = new SharedList(client);
    SHARED.set(client, shared);
  }
  return shared;
};

/**
 * Workbench's list, kept current from the server's `changed`, and read again after an outage; null until first read.
 * An older server has no Workbench: the list stays null and `missing` is true. Every part of a page shares one copy.
 */
export function useWorkThreadList(client: AppClient): ListState {
  const shared = sharedListOf(client);
  return useSyncExternalStore(shared.subscribe, shared.getSnapshot);
}

/** One thread's timeline, read again whenever that thread changes; null until read, or when it is gone. */
export function useWorkThread(
  client: AppClient,
  id: WorkThreadId,
): { readonly summary: WorkThreadSummary; readonly entries: readonly WorkThreadEntry[] } | null {
  const [read, setRead] = useState<{
    readonly summary: WorkThreadSummary;
    readonly entries: readonly WorkThreadEntry[];
  } | null>(null);
  useEffect(() => {
    let active = true;
    setRead(null);
    const load = (): void => {
      client
        .port(WorkThreadsPort)
        .read({ id })
        .then(
          (thread) => active && setRead(thread),
          () => active && setRead(null),
        );
    };
    load();
    const stopChanged = follow(client.subscribe(WorkThreadsPort, "changed"), (change) => {
      if (change.id === id) load();
    });
    const stopOutage = client.onOutage(load);
    return () => {
      active = false;
      stopChanged();
      stopOutage();
    };
  }, [client, id]);
  return read;
}
