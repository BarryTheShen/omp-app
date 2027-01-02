/**
 * Rings the wake-ups of the person's chats: at its time each hands its chat a notice, through the queue that keeps what is
 * for a chat until it takes it (`ports/A0/tasks.ts`). One timer waits for the next of them. A time that passed while the
 * server was off rings once at its start, however many there were.
 */
import { createHash } from "node:crypto";
import {
  AppFailure,
  asSentence,
  type SetWakeUpArgs,
  type StreamKey,
  streamKey,
  type ThreadId,
  WAKE_UPS_MAX,
  type WakeUp,
  type WakeUpId,
  WakeUpsPort,
  type WakeUpsResult,
} from "@omp-app/contracts";
import { type ToolCallAnswer, WakeUpRequest } from "@omp-app/contracts/chat-host";
import { isZone, nextAt } from "../agents/next-wake";
import { refusal } from "../agents/notes";
import { timeIn } from "../agents/words";
import { refuseOthers } from "../authority/your-yes";
import type { A0PortContext } from "../ports/A0/context";
import type { PortHandlerContext, PortRegistration } from "../registry/ports";
import type { KeptWakeUp, WakeUpBook } from "./book";
import { dayNumbers, lineOf, markOf, ringWords, spanWords, timeWords } from "./words";

/** The longest sleep: a clock that was set, or a computer that slept, is noticed within this. */
const LOOK_AT_LEAST_MS = 10 * 60_000;
/** One that could not be handed over is tried again after this. */
const AGAIN_MS = 60_000;
/** One looked at this far ahead of the clock was looked at by a clock that was wrong: it would not ring for days. */
const WRONG_CLOCK_MS = 24 * 60 * 60_000;
/** What the app says of a wake-up whose chat is gone. */
const NO_CHAT = "The chat no longer exists.";

const NO_ZONE =
  'zone: name the time zone as the time zone database does ("Asia/Shanghai"). The app does not know where the user is: ask them if you do not either.';

export interface WakeUpsContext {
  readonly book: WakeUpBook;
  /** Whether there is such a chat, one with a file or with its first reply under way; rejects when that cannot be told. */
  readonly known: (chat: ThreadId) => Promise<boolean>;
  readonly titleOf: (chat: ThreadId) => Promise<string | null>;
  /** Whether a chat is a job of an agent with a folder of its own: what wakes that agent stands on its page. */
  readonly isJob: (chat: ThreadId) => boolean;
  /**
   * Hands the chat a notice, on disk once this returns; `onFailed` hears when the chat could not be opened for it. The chat
   * takes the notice with this `id` once.
   */
  readonly tell: (
    chat: ThreadId,
    text: string,
    extras: { readonly id: string; readonly onFailed: (problem: string) => void },
  ) => Promise<void>;
  /** Whether a notice with these words still waits for the chat. */
  readonly waits: (chat: ThreadId, words: string) => boolean;
  /** Takes back a notice with these words that waits for the chat. */
  readonly takeBack: (chat: ThreadId, words: string) => void;
  /** Whether what comes over this connection is the user's own word (`authority/seal.ts`). */
  readonly counts: (connectionId: string) => boolean;
  readonly publish: (stream: StreamKey, payload: unknown) => unknown;
  readonly onProblem: (problem: string) => void;
  readonly now?: () => number;
}

export interface WakeUps {
  readonly registration: PortRegistration;
  readonly ofChat: NonNullable<A0PortContext["wakeUps"]>;
  /** A chat's, each in a line for an agent (`lineOf`). */
  readonly of: (chat: ThreadId) => readonly { readonly on: boolean; readonly line: string }[];
  /**
   * None of a chat's rings until the returned function is called: the person goes on with it in another one, and what is due
   * meanwhile rings in the one that has them then.
   */
  readonly hold: (chat: ThreadId) => () => void;
  /** Another chat has them from now on, as they are. */
  readonly goOver: (from: ThreadId, to: ThreadId) => Promise<void>;
  /** Rings what has come and waits for the next; the queue has to know by now what waits in it. */
  readonly look: () => Promise<void>;
  /** The queue changed: a notice may have reached its chat. */
  readonly queueChanged: () => void;
  readonly close: () => void;
}

/** The last time of a wake-up that came since it was looked at; null: none did. */
export function rungAt(wakeUp: KeptWakeUp, now: number): number | null {
  if (!wakeUp.on) return null;
  let at = nextAt(wakeUp, wakeUp.seen);
  if (at > now) return null;
  for (let next = nextAt(wakeUp, at); next <= now; next = nextAt(wakeUp, at)) at = next;
  return at;
}

/** Whether one rings at the same times, for the same chat, with the same words. */
const isSame = (one: SetWakeUpArgs, other: SetWakeUpArgs): boolean =>
  (["chat", "at", "zone", "text", "on"] as const).every((part) => one[part] === other[part]) &&
  one.days.toSorted().join() === other.days.toSorted().join();

const refusedArgs = (message: string): AppFailure =>
  new AppFailure({ code: "invalid_args", message, retryable: false });

export function createWakeUps(context: WakeUpsContext): WakeUps {
  const { book, now = Date.now } = context;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let looking: Promise<void> = Promise.resolve();
  let closed = false;
  let waiting = "";
  /** Since when the clock is that far behind what was looked at; null: it is not. */
  let behind: number | null = null;
  /** A chat as often as it is held. */
  const held: ThreadId[] = [];

  /**
   * Until when its times were looked at. By a clock that was wrong they begin where that is noticed; what is kept stays as
   * it is until it rings, as it may be the clock of now that is wrong, for a moment after the computer started.
   */
  const seenOf = ({ seen }: KeptWakeUp): number =>
    seen - now() < WRONG_CLOCK_MS ? seen : (behind ?? now());
  const nextOf = (wakeUp: KeptWakeUp): number | null =>
    wakeUp.on ? nextAt(wakeUp, Math.max(now(), seenOf(wakeUp))) : null;
  const waits = (wakeUp: KeptWakeUp): boolean => context.waits(wakeUp.chat, markOf(wakeUp));
  const waitingNow = (): string =>
    book
      .list()
      .filter(waits)
      .map(({ id }) => id)
      .join();
  const changed = (): void => {
    waiting = waitingNow();
    context.publish(streamKey(WakeUpsPort.name, "changed"), { at: now() });
  };

  const ring = async (wakeUp: KeptWakeUp, at: number): Promise<void> => {
    const { id, chat } = wakeUp;
    let problem: string | null = null;
    // One that still waits is told once: a chat that was paused for days hears no more of them than that.
    if (!waits(wakeUp)) {
      const known = await context.known(chat);
      // Changed, taken away or moved with its chat while that was read: it is looked at again as it is now.
      if (closed || book.get(id) !== wakeUp || held.includes(chat)) return;
      if (!known) {
        await book.note(id, { on: false, seen: now(), problem: NO_CHAT });
        return;
      }
      await context.tell(chat, ringWords(wakeUp, at), {
        // A server that ends after the chat took it and before the book has it leaves the next one to ring it again.
        id: `wake-up-${id}-${at}`,
        // Also heard before it is noted below that it rang.
        onFailed: (why) => {
          problem = `Could not send the wake-up for ${timeIn(wakeUp.zone, at)} to the chat. ${asSentence(why)}`;
          void book.note(id, { problem }).then(changed);
        },
      });
    }
    // Set anew while its chat was told: its times begin after that.
    if (book.get(id)?.seen === wakeUp.seen) await book.note(id, { seen: now(), last: at, problem });
  };

  const run = async (): Promise<void> => {
    if (closed) return;
    clearTimeout(timer);
    let soonest = LOOK_AT_LEAST_MS;
    let rang = false;
    behind = book.list().some(({ seen }) => seen - now() >= WRONG_CLOCK_MS)
      ? Math.min(behind ?? now(), now())
      : null;
    for (const { id } of book.list()) {
      // As it is now: one before it in the list took a while to ring.
      const wakeUp = book.get(id);
      const at = wakeUp === undefined ? null : rungAt({ ...wakeUp, seen: seenOf(wakeUp) }, now());
      if (wakeUp === undefined || at === null || held.includes(wakeUp.chat)) continue;
      rang = true;
      await ring(wakeUp, at).catch((error: unknown) => {
        soonest = AGAIN_MS;
        context.onProblem(error instanceof Error ? error.message : String(error));
      });
    }
    if (rang) changed();
    if (closed) return;
    const times = book.list().flatMap((each) => (each.on ? [nextAt(each, seenOf(each))] : []));
    // What is due already could not be handed over: that is not tried again at once.
    const next = times.map((at) => (at <= now() ? AGAIN_MS : at - now()));
    timer = setTimeout(() => void look(), Math.min(soonest, ...next));
    timer.unref?.();
  };
  const look = (): Promise<void> => {
    looking = looking.then(run).catch((error: unknown) => {
      // The others ring all the same.
      context.onProblem(error instanceof Error ? error.message : String(error));
      if (!closed) timer = setTimeout(() => void look(), AGAIN_MS);
    });
    return looking;
  };

  /**
   * Sets one from now on: a time that has passed today is one for the next day, and what waits of it is taken back; with
   * another text alone it waits on, as what is said there now. It stays by whoever wrote its text: the chat does what is
   * said there as theirs.
   */
  const put = async (
    wakeUp: Pick<KeptWakeUp, "id" | "chat" | "days" | "at" | "zone" | "text" | "on" | "by">,
  ): Promise<KeptWakeUp> => {
    const before = book.get(wakeUp.id);
    // Asked again after its answer was lost, or saved as it was: what rang meanwhile stays on its way to the chat.
    if (before !== undefined && isSame(before, wakeUp)) return before;
    const waited = before !== undefined && waits(before) ? before.last : null;
    if (before !== undefined) context.takeBack(before.chat, markOf(before));
    const isReworded = before !== undefined && isSame({ ...before, text: wakeUp.text }, wakeUp);
    const kept = {
      ...wakeUp,
      by: before?.text === wakeUp.text ? before.by : wakeUp.by,
      // It rings again for the time it waited for.
      seen: waited !== null && isReworded ? waited - 1 : now(),
      last: before?.last ?? null,
      problem: null,
    };
    await book.put(kept);
    changed();
    void look();
    return kept;
  };
  const remove = async (wakeUp: KeptWakeUp): Promise<void> => {
    context.takeBack(wakeUp.chat, markOf(wakeUp));
    await book.remove(wakeUp.id);
    changed();
  };
  /** Why this chat can have no such wake-up; null: it can. */
  const lacks = ({ chat, id, zone }: Pick<KeptWakeUp, "chat" | "id" | "zone">): string | null => {
    if (context.isJob(chat))
      return "This chat belongs to one job of an agent. Set the agent's triggers on its page.";
    if (!isZone(zone)) return `The time zone “${zone}” does not exist. ${NO_ZONE}`;
    if (book.get(id) === undefined && book.of(chat).length >= WAKE_UPS_MAX)
      return `This chat already has ${WAKE_UPS_MAX} wake-ups, which is the maximum. Remove one first.`;
    return null;
  };

  const list = async (): Promise<WakeUpsResult> => ({
    wakeUps: await Promise.all(
      book.list().map(async (kept): Promise<WakeUp> => {
        const { seen: _, ...wakeUp } = kept;
        const title = await context.titleOf(kept.chat).catch(() => null);
        return { ...wakeUp, title, next: nextOf(kept), waits: waits(kept) };
      }),
    ),
  });

  const answer = (text: string): ToolCallAnswer => ({ content: [{ type: "text", text }] });

  return {
    registration: {
      port: WakeUpsPort,
      context,
      handlers: {
        list,
        set: async (args: unknown, { connectionId }: PortHandlerContext): Promise<null> => {
          const asked = args as SetWakeUpArgs;
          refuseOthers(context.counts(connectionId), "Set the wake-up");
          const why = lacks(asked);
          if (why !== null) throw refusedArgs(why);
          if (!(await context.known(asked.chat))) throw refusedArgs(NO_CHAT);
          await put({ ...asked, by: "user" });
          return null;
        },
        remove: async (args: unknown): Promise<null> => {
          const wakeUp = book.get((args as { readonly id: WakeUpId }).id);
          if (wakeUp !== undefined) await remove(wakeUp);
          return null;
        },
      },
    },
    ofChat: {
      moved: (from, to) => {
        if (book.of(from).length > 0) void book.move(from, to).then(changed);
      },
      agentCall: async ({ threadId: chat }, raw, call) => {
        const read = WakeUpRequest.safeParse(raw);
        if (!read.success)
          return refusal(
            read.error.issues
              .map(({ path, message }) => `${path.join(".")}: ${message}`)
              .join("; "),
          );
        const { op, id, days, ...asked } = read.data;
        const its = book.of(chat);
        const named = its.find((each) => each.id === id);
        if (op === "list")
          return answer(
            its.length === 0
              ? "This chat has no wake-ups."
              : its.map((each) => lineOf(each, nextOf(each))).join("\n"),
          );
        if (id !== undefined && named === undefined)
          return op === "remove"
            ? answer(`This chat has no wake-up ${id} (any more).`)
            : refusal(`This chat has no wake-up ${id}; op "list" names those it has.`);
        if (op === "remove") {
          if (named === undefined) return refusal("id: name the one to remove");
          await remove(named);
          return answer(`Removed: ${lineOf(named, null).slice(2)}`);
        }
        const wakeUp = {
          // Asked again after the server was replaced it is the same one.
          id: named?.id ?? createHash("sha256").update(`${chat} ${call}`).digest("hex").slice(0, 8),
          chat,
          days: days === undefined ? (named?.days ?? [0, 1, 2, 3, 4, 5, 6]) : dayNumbers(days),
          at: asked.at ?? named?.at,
          zone: asked.zone ?? named?.zone,
          text: asked.text ?? named?.text,
          on: asked.on ?? named?.on ?? true,
          by: "chat" as const,
        };
        const { at, zone, text } = wakeUp;
        if (at === undefined) return refusal('at: say the time, such as "09:00"');
        if (zone === undefined) return refusal(NO_ZONE);
        if (text === undefined) return refusal("text: say what this chat does then");
        const why = lacks({ ...wakeUp, zone });
        if (why !== null) return refusal(why);
        const kept = await put({ ...wakeUp, at, zone, text });
        const next = nextOf(kept);
        return answer(
          next === null
            ? `The wake-up ${kept.id} (${timeWords(kept)}) is off.`
            : `Set: this chat is woken ${timeWords(kept)}, next ${timeIn(zone, next)}, in ${spanWords(next - now())}. Its id is ${kept.id}. The user sees it in this chat's menu, Wake-ups, and in Settings → App → Wake-ups.`,
        );
      },
    },
    of: (chat) =>
      book.of(chat).map((wakeUp) => ({ on: wakeUp.on, line: lineOf(wakeUp, nextOf(wakeUp)) })),
    hold: (chat) => {
      held.push(chat);
      return () => {
        held.splice(held.indexOf(chat), 1);
        void look();
      };
    },
    goOver: (from, to) => {
      // Not between a ring and the note of it: that one is the first chat's.
      const over = looking.then(() => book.move(from, to));
      looking = over;
      return over.then(changed);
    },
    look,
    queueChanged: () => {
      if (waitingNow() !== waiting) changed();
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
    },
  };
}
