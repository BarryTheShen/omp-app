/**
 * What the app's own notifications say, and when: a chat starts waiting for an answer from you (an approval, a
 * question), or a chat's turn ends, while no page shows that chat. An agent's chat works in many turns on its own: what
 * its job came to is told instead (`onNews`). A page that shows a chat tells the person itself; a short wait first lets a
 * page that is just coming back (a phone unlocked) take the chat over, and nothing is pushed then. A page whose link went
 * without a word (a phone in a lift) counts as showing it for some seconds: one that has not said by then that it showed
 * the turn's end is looked at once more. One notification per chat at a time: a newer one replaces it on the device (its
 * tag).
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

export interface PushTriggerOptions {
  readonly send: (message: PushMessage) => Promise<unknown>;
  /** The chats this server runs. */
  readonly running: () => readonly { readonly threadId: ThreadId }[];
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
  /** The waiting chats the server before this one had told of, and what keeps them for the next one. */
  readonly told?: {
    readonly before: readonly string[];
    readonly keep: (threadIds: readonly string[]) => void;
  };
  /** How long a page may take to come back before the push goes; 8 seconds by default. */
  readonly graceMs?: number;
  readonly timers?: {
    readonly set: (run: () => void, ms: number) => unknown;
    readonly clear: (handle: unknown) => void;
  };
}

/** How long after the first look a page that showed the chat is looked at again: its link is known to be silent by then. */
const LOOK_AGAIN_MS = 22_000;

/** Starts telling; returns what stops it. */
export function watchForPush(options: PushTriggerOptions): () => void {
  const grace = options.graceMs ?? 8_000;
  const set = options.timers?.set ?? ((run, ms) => setTimeout(run, ms));
  const clear =
    options.timers?.clear ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const pending = new Map<string, unknown>();
  let waitingBefore = new Set<string>(options.told?.before);
  let kept = [...waitingBefore].join();
  /** Told is what no look waits for any more: a server replaced before that leaves it to the next one. */
  const keepTold = (): void => {
    const told = [...waitingBefore].filter((threadId) => !pending.has(`waiting ${threadId}`));
    if (told.join() === kept) return;
    kept = told.join();
    options.told?.keep(told);
  };

  const later = (
    key: string,
    threadId: ThreadId | null,
    still: () => boolean,
    body: string,
    named?: string,
  ): void => {
    if (pending.has(key)) return;
    const look = (last: boolean): void => {
      pending.delete(key);
      const isShown = threadId !== null && options.watchers(threadId) > 0;
      if (isShown && !last && still())
        pending.set(
          key,
          set(() => look(true), LOOK_AGAIN_MS),
        );
      keepTold();
      if (isShown || !still()) return;
      const title =
        named === undefined && threadId !== null
          ? options.titleOf(threadId).catch(() => null)
          : Promise.resolve(named);
      void title
        .then((said) =>
          options.send({
            title: said || "A chat",
            body,
            ...(threadId === null
              ? { path: "/", tag: key }
              : { chat: threadId, tag: `chat-${threadId}` }),
          }),
        )
        .catch(() => undefined);
    };
    pending.set(
      key,
      set(() => look(false), grace),
    );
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
  const settling = set(() => {
    settled = true;
    lookAtWaiting();
  }, grace);
  const ifCompletionOn = (tell: () => void): void => {
    void options
      .completionOn()
      .catch(() => true)
      .then((on) => {
        if (on) tell();
      });
  };
  const stopNews = options.onNews(({ title, says, chat, done, still }) => {
    const tell = () => later(`job ${chat ?? title} ${says}`, chat, still, says, title);
    if (done) ifCompletionOn(tell);
    else tell();
  });
  const stopTurns = options.onTurnEnd((threadId) => {
    if (options.ofAgent(threadId)) return;
    const end = options.newest(threadId);
    ifCompletionOn(() => {
      // A turn that ended into a question is told as waiting, once.
      if (!options.waitingFor(threadId))
        later(
          `done ${threadId}`,
          threadId,
          () => end === 0 || options.shown(threadId) < end,
          "Complete",
        );
    });
  });
  return () => {
    stopWaiting();
    stopTurns();
    stopNews();
    clear(settling);
    for (const handle of pending.values()) clear(handle);
    pending.clear();
  };
}
