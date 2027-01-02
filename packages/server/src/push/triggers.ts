/**
 * What the app's own notifications say, and when: a chat starts waiting for an answer from you (an approval, a
 * question), or a chat's turn ends, while no page shows that chat. An agent's chat works in many turns on its own: what
 * its job came to is told instead (`onNews`). A page that shows a chat tells the person itself; a short wait first lets a
 * page that is just coming back (a phone unlocked) take the chat over, and nothing is pushed then. A page whose link went
 * without a word (a phone in a lift) counts as showing it for some seconds: one that has not said by then that it showed
 * the turn's end is looked at once more. One notification per chat at a time: a newer one replaces it on the device (its
 * tag). One that reached no push service is sent again some minutes on, while it still holds. What is still to be told is
 * kept for the next server (`Told`), which also tells of the turns that ended while there was none.
 */
import type { ThreadId } from "@omp-app/contracts";
import type { PushMessage } from "./service";

/** What an agent's job came to. */
export interface JobNews {
  readonly title: string;
  readonly says: string;
  /** Its chat; null when none ever started. */
  readonly chat: ThreadId | null;
  /** It is done, as a turn is that ended: told unless `completionOn` says no. */
  readonly done: boolean;
  readonly still: () => boolean;
}

/** What a server leaves to the next one (`push-told.json`). */
export interface Told {
  /** The chats that wait, and were told of. */
  readonly waiting: readonly string[];
  /** The chats in a turn, and those whose turn's end is still to be told. */
  readonly working: readonly string[];
}

/** How a chat stands that worked as the server before this one stopped; "cut": its turn had no end. */
export type Stands = "works" | "ended" | "cut";

export interface PushTriggerOptions {
  /** Sends to every device, or to these alone; `again`: those it did not get out to. */
  readonly send: (
    message: PushMessage,
    only?: readonly string[],
  ) => Promise<{ readonly sent: number; readonly again: readonly string[] }>;
  /** The chats this server runs. */
  readonly running: () => readonly { readonly threadId: ThreadId; readonly busy: boolean }[];
  readonly onBusyChange: (listener: () => void) => () => void;
  readonly waitingFor: (threadId: ThreadId) => boolean;
  readonly onWaitingChange: (listener: () => void) => () => void;
  readonly onTurnEnd: (listener: (threadId: ThreadId) => void) => () => void;
  /** Whether a chat is an agent's. */
  readonly ofAgent: (threadId: ThreadId) => boolean;
  readonly onNews: (listener: (news: JobNews) => void) => () => void;
  /** How many pages show the chat now, those whose link is silent left out. */
  readonly watchers: (threadId: ThreadId) => number;
  /** The number of a chat's newest event, and of its newest one that was on a screen. */
  readonly newest: (threadId: ThreadId) => number;
  readonly shown: (threadId: ThreadId) => number;
  readonly titleOf: (threadId: ThreadId) => Promise<string | null>;
  /** omp's `completion.notify`: a turn's end is told unless it is off. */
  readonly completionOn: () => Promise<boolean>;
  /** What the server before this one left, how a chat of it stands, and what keeps the same for the next one. */
  readonly told: {
    readonly before: Told;
    readonly stands: (threadId: ThreadId) => Promise<Stands>;
    readonly keep: (told: Told) => void;
  };
  /** How long a page may take to come back before the push goes; 8 seconds by default. */
  readonly graceMs?: number;
  readonly timers?: {
    readonly set: (run: () => void, ms: number) => unknown;
    readonly clear: (handle: unknown) => void;
  };
}

/**
 * How long after a look the next one comes: a page that showed the chat is looked at once more, its link known to be silent
 * by then, and a push that did not get out is sent again, three times at most.
 */
const AGAIN_MS = [22_000, 2 * 60_000, 10 * 60_000] as const;

/** Starts telling; returns what stops it. */
export function watchForPush(options: PushTriggerOptions): () => void {
  const grace = options.graceMs ?? 8_000;
  const set = options.timers?.set ?? ((run, ms) => setTimeout(run, ms));
  const clear =
    options.timers?.clear ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const pending = new Map<string, unknown>();
  /** What is not told yet, each with whether it still holds. */
  const owed = new Map<string, () => boolean>();
  /** The chats that worked as the server before this one stopped, until it is known how they stand. */
  const left = new Set(options.told.before.working);
  let waitingBefore = new Set(options.told.before.waiting);
  const busyNow = (): ThreadId[] =>
    options.running().flatMap(({ threadId, busy }) => (busy ? [threadId] : []));
  let kept = JSON.stringify(options.told.before);
  /** The chats that worked as this server stopped. */
  let stoppedIn: readonly ThreadId[] | undefined;

  const keepTold = (): void => {
    const working = [...(stoppedIn ?? busyNow()).filter((id) => !options.ofAgent(id)), ...left];
    for (const key of owed.keys()) if (key.startsWith("done ")) working.push(key.slice(5));
    const told: Told = {
      waiting: [...waitingBefore].filter((threadId) => !owed.has(`waiting ${threadId}`)),
      working: [...new Set(working)],
    };
    const said = JSON.stringify(told);
    if (said === kept) return;
    kept = said;
    options.told.keep(told);
  };

  const later = (
    key: string,
    threadId: ThreadId | null,
    still: () => boolean,
    body: string,
    named?: string,
    wait = grace,
  ): void => {
    let reached = false;
    const lookIn = (ms: number, times: number, only?: readonly string[]): void => {
      if (pending.has(key)) clear(pending.get(key));
      pending.set(
        key,
        set(() => look(times, only), ms),
      );
    };
    /** `times`: how often it was looked at before; `only`: the devices it did not get out to then. */
    const look = (times: number, only?: readonly string[]): void => {
      pending.delete(key);
      const isShown = threadId !== null && options.watchers(threadId) > 0;
      if (isShown && times === 0 && still()) {
        lookIn(AGAIN_MS[0], 1);
        return;
      }
      // Told from here on: a server that ends while it is on its way must not have the next one send it again.
      owed.delete(key);
      keepTold();
      if (isShown || !still()) return;
      const title =
        named === undefined && threadId !== null
          ? options.titleOf(threadId).catch(() => null)
          : Promise.resolve(named);
      void title
        .then((said) =>
          options.send(
            {
              title: said || "A chat",
              body,
              ...(threadId === null
                ? { path: "/", tag: key }
                : { chat: threadId, tag: `chat-${threadId}` }),
            },
            only,
          ),
        )
        .then(({ sent, again }) => {
          const next = AGAIN_MS[times];
          reached ||= sent > 0;
          // Another one of its kind took its place meanwhile.
          if (again.length === 0 || next === undefined || pending.has(key)) return;
          if (!reached) {
            owed.set(key, still);
            keepTold();
          }
          if (stoppedIn === undefined) lookIn(next, times + 1, again);
        })
        .catch(() => undefined);
    };
    owed.set(key, still);
    lookIn(wait, 0);
  };

  /** The chats an earlier server left running say one after another that they wait: till then one may still be missing. */
  let settled = false;
  const lookAtWaiting = (): void => {
    const now = new Set<string>(
      options
        .running()
        .map((each) => each.threadId)
        .filter((threadId) => options.waitingFor(threadId)),
    );
    for (const each of now) {
      const threadId = each as ThreadId;
      if (!waitingBefore.has(threadId)) {
        later(
          `waiting ${threadId}`,
          threadId,
          () => options.waitingFor(threadId),
          "Waiting for you",
        );
      }
    }
    waitingBefore = settled ? now : new Set([...waitingBefore, ...now]);
    keepTold();
  };
  const stopWaiting = options.onWaitingChange(lookAtWaiting);
  const ifCompletionOn = (tell: () => void, not?: () => void): void => {
    void options
      .completionOn()
      .catch(() => true)
      .then((on) => {
        if (on) tell();
        else not?.();
      });
  };
  const stopNews = options.onNews(({ title, says, chat, done, still }) => {
    const tell = () => later(`job ${chat ?? title} ${says}`, chat, still, says, title);
    if (done) ifCompletionOn(tell);
    else tell();
  });
  const ended = (threadId: ThreadId, wait?: number): void => {
    const key = `done ${threadId}`;
    const end = options.newest(threadId);
    const still = (): boolean =>
      !busyNow().includes(threadId) && (end === 0 || options.shown(threadId) < end);
    owed.set(key, still);
    const drop = (): void => {
      if (owed.get(key) === still) owed.delete(key);
      keepTold();
    };
    ifCompletionOn(() => {
      if (stoppedIn !== undefined) return;
      // A turn that ended into a question is told as waiting, once.
      if (options.waitingFor(threadId)) drop();
      else later(key, threadId, still, "Completed", undefined, wait);
    }, drop);
  };
  const stopTurns = options.onTurnEnd((threadId) => {
    left.delete(threadId);
    if (!options.ofAgent(threadId)) ended(threadId);
    keepTold();
  });
  const stopBusy = options.onBusyChange(keepTold);

  /** Tells of the turns that ended while no server was there; a chat nobody can say this of yet is asked again. */
  let asking: unknown;
  const lookAtLeft = async (times: number): Promise<void> => {
    await Promise.all(
      [...left].map(async (each) => {
        const threadId = each as ThreadId;
        const stands = await options.told.stands(threadId).catch(() => "works" as const);
        // Meanwhile its end was heard, or this server stopped.
        if (stoppedIn !== undefined || !left.has(each)) return;
        const works = busyNow().includes(threadId);
        if (stands === "works" && !works) return;
        left.delete(each);
        // A page that shows it came after the end: it read the chat with it.
        if (!works && stands === "ended" && options.watchers(threadId) === 0) ended(threadId, 0);
        keepTold();
      }),
    );
    if (stoppedIn !== undefined || left.size === 0) return;
    const next = AGAIN_MS[times];
    if (next !== undefined) asking = set(() => void lookAtLeft(times + 1), next);
    else {
      left.clear();
      keepTold();
    }
  };
  const settling = set(() => {
    settled = true;
    lookAtWaiting();
    void lookAtLeft(0);
  }, grace);
  return () => {
    stopWaiting();
    stopTurns();
    stopNews();
    stopBusy();
    clear(settling);
    clear(asking);
    for (const handle of pending.values()) clear(handle);
    pending.clear();
    for (const [key, still] of owed) if (!still()) owed.delete(key);
    stoppedIn = busyNow();
    keepTold();
  };
}
