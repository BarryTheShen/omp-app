/**
 * Going on with a chat in another program, from the chat's menu (`A0.goOn`): what the person is asked, and what comes of
 * it. For the web and the iPhone app, no DOM.
 */
import type { AppClient } from "@omp-app/client";
import { type GoOnLook, GoOnPort, type HarnessInfo, type ThreadId } from "@omp-app/contracts";
import { useSyncExternalStore } from "react";
import { harnessOf, noteHarnesses } from "../chat/harness";
import { OMP_ID } from "../chat/newChatsOn";
import { newSendId } from "../chat/sendOnce";
import { type WaitProbe, waitOnShow } from "../perf/waits";

const count = (one: string, more: string) => (n: number) =>
  n === 1 ? one : more.replace("#", String(n));

export const GO_ON = {
  menu: (program: string) => `Continue in ${program}…`,
  title: (program: string) => `Continue in ${program}`,
  what: (program: string, title: string) =>
    `This starts a new chat on ${program} with a summary and the last messages of “${title}”. The existing chat does not change.`,
  go: "Continue",
  writing: "Writing the summary…",
  long: "This can take a few minutes. If you hide this, the work continues, and the new chat appears in the list.",
  stop: "Stop",
  hide: "Hide",
  /** Of the chat `title`, said by itself. */
  failed: (title: string, why: string) => `“${title}”: ${why}`,
} as const;

const along = (one: string, more: string) => {
  const label = count(one, more);
  return (n: number): string | null => (n === 0 ? null : label(n));
};
const threadsAlong = along("Move its open thread", "Move its # open threads");
const threadsAndRequests = along(
  "Move its open thread and the feature requests",
  "Move its # open threads and the feature requests",
);
const messagesAlong = along("Move the waiting message", "Move the # waiting messages");
const wakeUpsAlong = along("Move its wake-up", "Move its # wake-ups");

/** What could go along, each under a switch of its own; the feature requests go with the threads they come in. */
export function offers({
  threads,
  requests,
  messages,
  wakeUps,
}: GoOnLook): readonly { readonly what: keyof Takes; readonly label: string }[] {
  const labels = [
    [
      "threads",
      requests
        ? (threadsAndRequests(threads) ?? "Move the feature requests")
        : threadsAlong(threads),
    ],
    ["messages", messagesAlong(messages)],
    ["wakeUps", wakeUpsAlong(wakeUps)],
  ] as const;
  return labels.flatMap(([what, label]) => (label === null ? [] : [{ what, label }]));
}

const jobsIn = count("1 background job", "# background jobs");

/** What goes on in the chat, and what stays its own, in a sentence each. */
export function stays({ working, jobs, toAll }: GoOnLook): readonly string[] {
  const parts = [...(working ? ["its reply"] : []), ...(jobs === 0 ? [] : [jobsIn(jobs)])];
  return [
    ...(parts.length === 0 ? [] : [`The existing chat continues ${parts.join(" and ")}.`]),
    ...(toAll
      ? [
          "Only the existing chat can message all chats. You can allow this for the new chat in its menu.",
        ]
      : []),
  ];
}

export type Takes = Readonly<Record<"threads" | "messages" | "wakeUps", boolean>>;

/** One that is asked about, or whose summary is written. */
export interface GoingOn {
  readonly chat: ThreadId;
  readonly title: string;
  readonly to: HarnessInfo;
  /** What could go along; null until the server has said it. */
  readonly look: GoOnLook | null;
  readonly takes: Takes;
  /** The press whose summary is written; null while the person is asked. */
  readonly press: string | null;
  /** Why it did not come about. */
  readonly problem: string | null;
}

const NONE: readonly HarnessInfo[] = [];
const said = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/**
 * One at a time is on the screen. One that is hidden while its summary is written goes on; its new chat stands in the
 * list then, and only if it fails it comes back.
 */
export class GoOn {
  readonly #client: AppClient;
  readonly #listeners = new Set<() => void>();
  readonly #stopped = new Set<string>();
  #now: GoingOn | null = null;
  /** The person's wait for what could go along. */
  #wait: WaitProbe | null = null;
  #all = NONE;
  readonly #others = new Map<string, readonly HarnessInfo[]>();

  constructor(client: AppClient) {
    this.#client = client;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): GoingOn | null => this.#now;

  /** The programs a chat can be gone on with in: each but its own. The same list for as long as they are the same. */
  programs(chat: ThreadId): readonly HarnessInfo[] {
    const all = this.#client.hasCapability("host.go-on") ? this.#client.harnesses : NONE;
    if (all !== this.#all) {
      this.#all = all;
      this.#others.clear();
    }
    const own = harnessOf(chat) ?? OMP_ID;
    const known = this.#others.get(own);
    if (known !== undefined) return known;
    const others = all.filter(({ id }) => id !== own);
    this.#others.set(own, others);
    return others;
  }

  /** Asks the person about a chat. */
  ask(chat: ThreadId, title: string, to: HarnessInfo): void {
    const takes = { threads: true, messages: true, wakeUps: true };
    const asked: GoingOn = { chat, title, to, look: null, takes, press: null, problem: null };
    this.#show(asked);
    this.#wait = waitOnShow(this.#client, "go on: what goes along");
    const answer = (what: Partial<GoingOn>): void => {
      if (this.#now === asked) this.#show({ ...asked, ...what });
    };
    this.#client
      .port(GoOnPort)
      .look({ chat })
      .then(
        (look) => answer({ look }),
        (failure: unknown) => answer({ problem: said(failure) }),
      );
  }

  take(what: keyof Takes, along: boolean): void {
    if (this.#now !== null)
      this.#show({ ...this.#now, takes: { ...this.#now.takes, [what]: along } });
  }

  /**
   * Begins the new chat; `open` shows it, unless this was hidden meanwhile. When it fails after that, `later` may say
   * why in a way of its own, where it cannot come back over what is on the screen by then; false: it comes back.
   */
  async begin(
    open: (chat: ThreadId) => void,
    later: (problem: string) => boolean = () => false,
  ): Promise<void> {
    const asked = this.#now;
    if (asked === null || asked.press !== null) return;
    const press = newSendId();
    const { chat, to, takes } = asked;
    const writing: GoingOn = { ...asked, press, problem: null };
    this.#show(writing);
    try {
      const harness = to.id === OMP_ID ? undefined : to.id;
      const { chat: next } = await this.#client
        .port(GoOnPort)
        .begin({ id: press, chat, ...(harness === undefined ? {} : { harness }), ...takes });
      noteHarnesses([{ id: next, harness }]);
      if (this.#now !== writing) return;
      this.#show(null);
      open(next);
    } catch (failure) {
      if (this.#stopped.delete(press)) return;
      if (this.#now !== writing && later(said(failure))) return;
      this.#show({ ...asked, problem: said(failure) });
    }
  }

  /** Takes it back. Too late once the new chat is there: it opens in a moment. */
  async stop(): Promise<void> {
    const now = this.#now;
    if (now?.press != null) {
      this.#stopped.add(now.press);
      const { cancelled } = await this.#client
        .port(GoOnPort)
        .cancel({ id: now.press })
        .catch(() => ({ cancelled: false }));
      if (!cancelled) {
        this.#stopped.delete(now.press);
        return;
      }
    }
    if (this.#now === now) this.#show(null);
  }

  hide(): void {
    this.#show(null);
  }

  #show(next: GoingOn | null): void {
    if (next !== null && next.look !== null) this.#wait?.shown();
    else this.#wait?.left();
    this.#wait = null;
    this.#now = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

const each = new WeakMap<AppClient, GoOn>();

/** The one of the server `client` talks to. */
export function goOn(client: AppClient): GoOn {
  let found = each.get(client);
  if (found === undefined) {
    found = new GoOn(client);
    each.set(client, found);
  }
  return found;
}

export function useGoingOn(client: AppClient): GoingOn | null {
  const on = goOn(client);
  return useSyncExternalStore(on.subscribe, on.getSnapshot);
}
