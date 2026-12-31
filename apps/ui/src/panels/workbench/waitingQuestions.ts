/**
 * Every question that waits on the person, in every chat (`A0.threads.waiting`), kept while the page shows it or its
 * count: read when a part of the page starts following it and after an outage, and moved in place by what each change
 * says. No DOM: the phone shows them one at a time (`round.ts`).
 */
import type { AppClient } from "@omp-app/client";
import {
  type ThreadId,
  WAITING_WORDS_MAX,
  type WaitingQuestion,
  type WorkThreadQuestionType,
  type WorkThreadShares,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useMemo, useRef, useSyncExternalStore } from "react";
import { useOpenQuestions } from "../../dashboard/openQuestions";
import { follow } from "../../follow";
import { useQuestionClocks } from "./questionClocks";
import { sortsQuestions, typeOf, useQuestionTypes } from "./questionTypes";
import { isAway, itemsOf, type RoundItem, threadKey, type WaitingItems } from "./round";
import { isOf } from "./shares";
import type { ThreadChange } from "./threads";

/**
 * The questions after one change. `sure` is false when the change does not tell enough and they are to be read again: a
 * chat not named among them, or a count that is not the server's own (one put away on another device, or back again).
 * `said`: what the thread's chat wrote just before the change.
 */
export function withWaitingChange(
  held: readonly WaitingQuestion[],
  { id, summary, entry }: ThreadChange,
  now: number,
  said?: string,
): { readonly questions: readonly WaitingQuestion[]; readonly sure: boolean } {
  if (id === null || summary === undefined) return { questions: held, sure: false };
  const own = held.filter(({ thread }) => thread === id);
  if (summary.state === "closed")
    return {
      questions: own.length === 0 ? held : held.filter(({ thread }) => thread !== id),
      sure: true,
    };
  let mine = own;
  let named = true;
  if (entry?.type === "answer")
    mine = own.filter(({ ask, question }) => ask !== entry.ask || question.id !== entry.questionId);
  else if (entry?.type === "sent")
    mine = own.filter(
      ({ ask, question }) => ask !== entry.ask || !entry.questionIds.includes(question.id),
    );
  else if (entry?.type === "question") {
    const chat = held.find((each) =>
      summary.owner === null ? each.thread === id : each.chat === summary.owner,
    );
    named = chat !== undefined;
    mine = [
      ...own.filter(({ ask }) => ask !== entry.id),
      ...entry.questions.map(
        (question): WaitingQuestion => ({
          thread: id,
          title: summary.title,
          chat: chat?.chat ?? summary.owner,
          chatTitle: chat?.chatTitle ?? null,
          ask: entry.id,
          askedAt: entry.at,
          question,
          ...(said === undefined ? {} : { words: said.slice(0, WAITING_WORDS_MAX) }),
        }),
      ),
    ];
  }
  // Its time came: it waits again.
  if (mine.some(({ until }) => until !== undefined && until <= now))
    mine = mine.map(({ until, ...asked }) =>
      until === undefined || until <= now ? asked : { ...asked, until },
    );
  if (mine.some(({ title }) => title !== summary.title))
    mine = mine.map((each) => ({ ...each, title: summary.title }));
  const sure =
    named &&
    mine.filter((each) => !isAway(each, now)).length === summary.unanswered &&
    mine.every(({ chat }) => summary.owner === null || chat === summary.owner);
  if (mine === own || (mine.length === own.length && mine.every((each, at) => each === own[at])))
    return { questions: held, sure };
  const questions =
    entry?.type === "question"
      ? // The thread asked in last comes first.
        [...mine, ...held.filter(({ thread }) => thread !== id)]
      : held.flatMap((each) => {
          if (each.thread !== id) return each;
          return (
            mine.find(
              ({ ask, question }) => ask === each.ask && question.id === each.question.id,
            ) ?? []
          );
        });
  return { questions, sure };
}

/** What of it waits in one chat's Workbench, its own threads and those shared with it, and what stops the chat. */
export function waitingIn(
  chat: ThreadId,
  { answer, toDo }: WaitingItems,
  shares: WorkThreadShares,
): WaitingItems {
  const here = (item: RoundItem): boolean =>
    item.kind === "omp"
      ? item.chat === chat
      : isOf({ id: item.asked.thread, owner: item.chat }, chat, shares);
  return { answer: answer.filter(here), toDo: toDo.filter(here) };
}

/** One connection's waiting questions, shared by the dashboard's button and the round. */
class WaitingList {
  #questions: readonly WaitingQuestion[] | null = null;
  readonly #listeners = new Set<() => void>();
  #stop: (() => void) | null = null;
  #reading = false;
  #again = false;
  /**
   * What was heard since the read on its way was asked for, which may have been answered before: an answered question was
   * asked again until the read after it.
   */
  #news: { readonly change: ThreadChange; readonly said: string | undefined }[] = [];
  /** What is kept is from before nobody followed them: an answer since then is not in it. */
  #old = false;
  /** What each thread's chat wrote in it last, until something else is added to the thread. */
  readonly #said = new Map<string, string>();
  readonly #client: AppClient;

  constructor(client: AppClient) {
    this.#client = client;
  }

  readonly getSnapshot = (): readonly WaitingQuestion[] | null => this.#questions;
  /** As the server has them; null until they are read again. */
  readonly getCurrent = (): readonly WaitingQuestion[] | null =>
    this.#old ? null : this.#questions;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    if (this.#stop === null) {
      const stopChanges = follow(this.#client.subscribe(WorkThreadsPort, "changed"), this.#heard);
      const stopOutages = this.#client.onOutage(this.#read);
      this.#stop = () => {
        stopChanges();
        stopOutages();
      };
      this.#read();
    }
    return () => {
      this.#listeners.delete(listener);
      if (this.#listeners.size > 0) return;
      this.#stop?.();
      this.#stop = null;
      this.#old = true;
      this.#said.clear();
    };
  };

  readonly #heard = (change: ThreadChange): void => {
    const { id, entry } = change;
    const said = id === null ? undefined : this.#said.get(id);
    if (id !== null && entry !== undefined) {
      if (entry.type === "update") this.#said.set(id, entry.text);
      else this.#said.delete(id);
    }
    if (this.#reading) this.#news.push({ change, said });
    if (this.#questions === null) return;
    const { questions, sure } = withWaitingChange(this.#questions, change, Date.now(), said);
    this.#set(questions);
    if (!sure && !this.#reading) this.#read();
  };

  readonly #read = (): void => {
    if (!this.#client.hasCapability("host.threads-waiting")) return;
    if (this.#reading) {
      this.#again = true;
      return;
    }
    this.#reading = true;
    this.#client
      .port(WorkThreadsPort)
      .waiting({})
      .then(
        ({ questions }) => {
          // Asked for before the ones who follow it now came, it may miss what was answered in between: read once more.
          this.#old = this.#stop === null || (this.#old && this.#again);
          let now: readonly WaitingQuestion[] = questions;
          const unsure = new Set<string | null>();
          for (const { change, said } of this.#news) {
            const after = withWaitingChange(now, change, Date.now(), said);
            now = after.questions;
            if (after.sure) unsure.delete(change.id);
            else unsure.add(change.id);
          }
          if (unsure.size > 0) this.#again = true;
          this.#set(now);
        },
        // The link: read again once it is back (`onOutage`).
        () => {
          if (this.#news.length > 0) this.#again = true;
        },
      )
      .finally(() => {
        this.#reading = false;
        this.#news = [];
        if (!this.#again) return;
        this.#again = false;
        if (this.#stop !== null) this.#read();
      });
  };

  #set(questions: readonly WaitingQuestion[]): void {
    if (questions === this.#questions) return;
    this.#questions = questions;
    for (const listener of [...this.#listeners]) listener();
  }
}

const lists = new WeakMap<AppClient, WaitingList>();
export function waitingOf(client: AppClient): WaitingList {
  const list = lists.get(client) ?? new WaitingList(client);
  lists.set(client, list);
  return list;
}

/**
 * What waits on the person now, in a round's order; null until it is read, and on a server that cannot say. A list shows
 * what it knew before while it is read again; a round (`current`) does not ask what has its answer by now.
 */
export function useWaitingItems(client: AppClient, current = false): WaitingItems | null {
  const list = waitingOf(client);
  const waiting = useSyncExternalStore(
    list.subscribe,
    current ? list.getCurrent : list.getSnapshot,
  );
  const { chats, problem } = useOpenQuestions(client, current);
  const types = useQuestionTypes(client);
  const clockOf = useQuestionClocks(client);
  // Without the types every question would be one to answer for a moment.
  const sorting = types === null && sortsQuestions(client);
  // An answered question may lose its type a moment before it leaves the list: it stays what it was.
  const last = useRef(new Map<string, WorkThreadQuestionType>());
  return useMemo(() => {
    if (waiting === null || sorting || (chats === null && problem === null)) return null;
    const typed = (asked: WaitingQuestion): WorkThreadQuestionType | null => {
      if (types === null) return null;
      const { thread, ask, question } = asked;
      const key = threadKey(asked);
      const now = typeOf(types, { thread, ask, question: question.id });
      if (now !== null) last.current.set(key, now);
      // One just asked has none yet.
      return now ?? last.current.get(key) ?? "decide";
    };
    return itemsOf(chats ?? [], waiting, typed, Date.now(), clockOf);
  }, [waiting, types, clockOf, sorting, chats, problem]);
}
