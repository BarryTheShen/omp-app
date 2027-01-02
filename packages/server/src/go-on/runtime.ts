/**
 * Going on with a chat in another program (`A0.goOn`): a new chat there begins with what this one's model writes for it
 * and with its last messages, has its name, and takes its open threads (with the feature requests, where those come to it)
 * and waiting messages along, and its wake-ups, if the person wants that. This one stays as it is. Once the new chat is there nothing undoes it: what of the rest does not come about is
 * logged, and stays with this one.
 */
import {
  AppFailure,
  type FolderPath,
  type GoOnArgs,
  type GoOnLook,
  GoOnPort,
  type SessionFile,
  type SessionFilePath,
  type ThreadId,
  type WorkThreadId,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { splitAppNotice, withAppNotice } from "@omp-app/contracts/app-notice";
import type {
  ChatHostImage,
  ChatHostMethodMap,
  LeaveNoticeParams,
  QueuedMessage,
  SummedUpForAnother,
} from "@omp-app/contracts/chat-host";
import type { Logger } from "../logging";
import type { TaskDelivery } from "../ports/A0/tasks";
import { THREAD_NOTICE_SOURCE } from "../ports/A0/work-threads";
import type { PortHandlerContext, PortRegistration } from "../registry/ports";
import { CHAT_THREAD_NOTICE_SOURCE } from "../threads/agent";
import type { WakeUps } from "../wake-ups/runtime";
import { WAKE_UP_NOTICE_SOURCE } from "../wake-ups/words";
import { EARLIER_CHAT, earlierWords, laterWords } from "./words";

export interface GoOnContext {
  /** A chat's row; null while its first reply runs and it has no file; undefined: there is no such chat. */
  readonly rowOf: (chat: ThreadId) => Promise<SessionFile | null | undefined>;
  /** Whether a chat is a job of an agent with a folder of its own: it is that one's, and ends with the job. */
  readonly isJob: (chat: ThreadId) => boolean;
  /** Whose chat a file is; undefined: omp's. */
  readonly harnessOf: (file: SessionFilePath) => string | undefined;
  /** A harness by its name; absent: omp. */
  readonly nameOf: (harness: string | undefined) => string;
  readonly chats: {
    /** What its program says; undefined: none runs it. */
    read<Method extends "get_state" | "get_jobs">(
      chat: ThreadId,
      method: Method,
      params: ChatHostMethodMap[Method]["params"],
    ): Promise<ChatHostMethodMap[Method]["result"] | undefined>;
    sumUp(chat: ThreadId): Promise<SummedUpForAnother>;
    /** What its program has not taken up yet, taken out of there: those whose text `goes`. */
    takeWaiting(chat: ThreadId, goes: (text: string) => boolean): Promise<readonly QueuedMessage[]>;
    /** Begins a chat in the folder with a message. */
    start(folder: FolderPath, harness: string | undefined, text: string): Promise<TaskDelivery>;
    name(chat: ThreadId, title: string): Promise<void>;
    /** Hands it a message, also when it cannot take one just now. */
    tell(chat: ThreadId, text: string, images: readonly ChatHostImage[]): Promise<void>;
    /** Has it read a notice with its next turn, and stand in it at once where its program can. */
    leave(chat: ThreadId, notice: Pick<LeaveNoticeParams, "source" | "text">): void;
  };
  /** What the server keeps for a chat until it is free, or until its time comes. */
  readonly queue: {
    waitingFor(chat: ThreadId): readonly string[];
    goOver(from: ThreadId, to: ThreadId, goes: (text: string) => boolean): Promise<void>;
  };
  readonly threads: {
    /** The open ones it works in: its own, and those another chat shares with it. */
    openIn(chat: ThreadId): readonly WorkThreadSummary[];
    goOver(thread: WorkThreadId, from: ThreadId, to: ThreadId): Promise<void>;
  };
  readonly wakeUps: Pick<WakeUps, "of" | "hold" | "goOver">;
  /** Has the chats the person named to this one with @ count as named to the new one. */
  readonly keepNamed: (from: ThreadId, to: ThreadId) => Promise<void>;
  /** Makes the new chat a persistent agent where this one is. */
  readonly keepPersistent: (from: ThreadId, to: ThreadId) => void;
  readonly requests: {
    /** Whether the feature requests for the app come to this chat. */
    comeTo(chat: ThreadId): boolean;
    /** Has them come to the new chat in its place, a persistent agent by then. */
    goOver(from: ThreadId, to: ThreadId): void;
  };
  /** Whether a chat may send messages to all: that stays with the one the person allowed it. */
  readonly mayTellAll: (chat: ThreadId) => boolean;
  /** Whether what comes over this connection is the user's own word (`authority/seal.ts`). */
  readonly counts: (connectionId: string) => boolean;
  readonly logger?: Logger;
}

interface Press {
  readonly done: Promise<{ readonly chat: ThreadId }>;
  /** Until the new chat begins it can be taken back. */
  begun: boolean;
  cancelled: boolean;
}

/** So many presses are known by their ids, for an app that asks again as its answer was lost. */
const PRESSES_KEPT = 50;

/** The notices that say what the person, or another chat, wrote in a thread. */
const OF_A_THREAD: ReadonlySet<string> = new Set([THREAD_NOTICE_SOURCE, CHAT_THREAD_NOTICE_SOURCE]);

/**
 * What of what waits goes along: the person's messages, with the threads what was written in those, and with the wake-ups
 * one that rang already. Any other notice is for the chat it waits in.
 */
const goesAlong =
  ({ threads, messages, wakeUps }: Pick<GoOnArgs, "threads" | "messages" | "wakeUps">) =>
  (text: string): boolean => {
    const notice = splitAppNotice(text);
    if (notice === null) return messages;
    if (notice.source === WAKE_UP_NOTICE_SOURCE) return wakeUps;
    return threads && OF_A_THREAD.has(notice.source);
  };

const refused = (message: string): AppFailure =>
  new AppFailure({ code: "invalid_args", message, retryable: false });

export function createGoOn(context: GoOnContext): PortRegistration {
  const { chats, queue, threads: work, logger } = context;
  const presses = new Map<string, Press>();

  const saved = async (chat: ThreadId): Promise<SessionFile> => {
    if (context.isJob(chat))
      throw refused("This chat belongs to one job of an agent and ends with the job.");
    const row = await context.rowOf(chat);
    if (row === undefined)
      throw new AppFailure({
        code: "not_found",
        message: "This chat no longer exists.",
        retryable: false,
      });
    if (row === null) throw refused("Wait for the first answer in this chat.");
    return row;
  };

  const at = async (chat: ThreadId) => {
    const [state, jobs] = await Promise.all([
      chats.read(chat, "get_state", {}),
      chats.read(chat, "get_jobs", {}),
    ]);
    const { steering = [], followUp = [] } = state?.queuedMessages ?? {};
    return {
      waiting: [...steering, ...followUp, ...queue.waitingFor(chat)],
      working: state?.isStreaming === true,
      jobs: jobs?.jobs?.running.length ?? 0,
    };
  };

  /** Does what the new chat can do without. */
  const attempt = async (what: string, act: () => unknown): Promise<void> => {
    try {
      await act();
    } catch (error) {
      logger?.warn("go_on.left_out", { what, error: String(error) });
    }
  };

  /** Only the person says whose the requests are. */
  const hasRequests = (chat: ThreadId, connectionId: string): boolean =>
    context.requests.comeTo(chat) && context.counts(connectionId);

  const begin = async (
    args: GoOnArgs,
    connectionId: string,
    press: Press,
  ): Promise<{ readonly chat: ThreadId }> => {
    const { chat, harness } = args;
    const { displayTitle, title: given, firstPrompt, cwd, sessionFile } = await saved(chat);
    // As the chat lists name it.
    const title = displayTitle ?? given ?? firstPrompt;
    const pressedAt = Date.now();
    const written = await chats.sumUp(chat);
    const summaryMs = Date.now() - pressedAt;
    if (press.cancelled)
      throw new AppFailure({ code: "cancelled", message: "Not gone on.", retryable: false });
    if (written.last === "") throw refused("This chat has no messages yet.");
    press.begun = true;

    const { waiting, working, jobs } = await at(chat);
    const waking = context.wakeUps.of(chat);
    const wakeUps = args.wakeUps ? waking.map(({ line }) => line) : [];
    const stillWake = args.wakeUps ? 0 : waking.filter(({ on }) => on).length;
    const goes = goesAlong(args);
    const led = args.threads ? work.openIn(chat) : [];
    const requests = args.threads && hasRequests(chat, connectionId);
    const words = earlierWords({
      chat: { id: chat, title, on: context.nameOf(context.harnessOf(sessionFile)) },
      file: sessionFile,
      written,
      threads: led,
      requests,
      wakeUps,
      more: waiting.some(goes),
      stays: [
        ...(working ? ["a reply"] : []),
        ...(jobs === 0 ? [] : [`${jobs} ${jobs === 1 ? "job" : "jobs"} in the background`]),
        ...(stillWake === 0 ? [] : [`${stillWake} ${stillWake === 1 ? "wake-up" : "wake-ups"}`]),
      ],
    });
    const sent = await chats.start(cwd, harness, withAppNotice(EARLIER_CHAT, words));
    if (sent.outcome !== "sent") {
      const why = "problem" in sent ? sent.problem : "Could not start a chat now. Try again later.";
      throw new AppFailure({ code: "unavailable", message: why, retryable: true });
    }

    const next = sent.threadId;
    const { problem } = written;
    logger?.info("go_on.begun", {
      chat,
      next,
      harness,
      summaryMs,
      ms: Date.now() - pressedAt,
      problem,
    });
    if (title !== null) await attempt("name", () => chats.name(next, title));
    await attempt("named", () => context.keepNamed(chat, next));
    await attempt("persistent", () => context.keepPersistent(chat, next));
    if (requests) await attempt("requests", () => context.requests.goOver(chat, next));
    for (const { id } of led) await attempt(`thread ${id}`, () => work.goOver(id, chat, next));
    if (wakeUps.length > 0) await attempt("wake-ups", () => context.wakeUps.goOver(chat, next));
    await attempt("messages", async () => {
      for (const { text, images = [] } of await chats.takeWaiting(chat, goes))
        await chats.tell(next, text, images);
    });
    await attempt("queue", () => queue.goOver(chat, next, goes));
    const later = { id: next, title, on: context.nameOf(harness) };
    chats.leave(chat, laterWords(later, { threads: led, requests, wakeUps }));
    return { chat: next };
  };

  const pressed = (args: GoOnArgs, connectionId: string): Press => {
    const before = presses.get(args.id);
    if (before !== undefined) return before;
    const { promise, resolve, reject } = Promise.withResolvers<{ readonly chat: ThreadId }>();
    const press: Press = { done: promise, begun: false, cancelled: false };
    presses.set(args.id, press);
    for (const id of [...presses.keys()].slice(0, -PRESSES_KEPT)) presses.delete(id);
    const letRing = args.wakeUps ? context.wakeUps.hold(args.chat) : () => undefined;
    begin(args, connectionId, press).finally(letRing).then(resolve, reject);
    return press;
  };

  return {
    port: GoOnPort,
    context,
    handlers: {
      look: async (args: unknown, { connectionId }: PortHandlerContext): Promise<GoOnLook> => {
        const { chat } = args as { readonly chat: ThreadId };
        await saved(chat);
        const { waiting, ...rest } = await at(chat);
        const messages = waiting.filter(
          goesAlong({ threads: false, messages: true, wakeUps: false }),
        ).length;
        const requests = hasRequests(chat, connectionId);
        const wakeUps = context.wakeUps.of(chat).length;
        const toAll = context.mayTellAll(chat);
        return { threads: work.openIn(chat).length, requests, messages, wakeUps, ...rest, toAll };
      },
      begin: (args: unknown, { connectionId }: PortHandlerContext) =>
        pressed(args as GoOnArgs, connectionId).done,
      cancel: async (args: unknown): Promise<{ readonly cancelled: boolean }> => {
        const press = presses.get((args as { readonly id: string }).id);
        if (press === undefined || press.begun) return { cancelled: false };
        press.cancelled = true;
        return { cancelled: true };
      },
    },
  };
}
