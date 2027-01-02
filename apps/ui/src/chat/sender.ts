/**
 * Sending a chat's messages, the same in every app that shows the chat (the web page's `ChatController`, the phone's
 * `NativeChat`): a message shows from the press on, in a chat still opening and on a dead link too, is kept on the
 * device until the server has it (`unsent.ts`), and is taken once however often it goes out (`sendOnce`).
 */
import { type AppClient, LinkLost, picturesAhead } from "@omp-app/client";
import {
  AppFailure,
  type ChatSessionClient,
  ChatSessionPort,
  type FolderPath,
  splitAppNotice,
  type ThreadId,
} from "@omp-app/contracts";
import type { ChatHostImage, ChatHostMethodMap, QueuedMessage } from "@omp-app/contracts/chat-host";
import { TakenBack, timedSend } from "../perf/sends";
import { sendingHere, sentByNone } from "./sendingHere";
import { newSendId, sendOnce } from "./sendOnce";
import type { ChatStore } from "./store";
import {
  type AskedBack,
  askedBack,
  beginsChat,
  threadHome,
  UNSENT_FOR_MS,
  type UnsentHome,
  type UnsentMessage,
  unsentMessages,
} from "./unsent";

type Prompt = ChatHostMethodMap["prompt"]["params"];

/** "began": a reply follows the message; "joined": it went into the running one; "none": omp handled it where it stood. */
export type SendOutcome = "began" | "joined" | "none";

/**
 * The chat opens again by itself (the link went down under its open), or another takes its place: what it had on its way
 * stays kept, and goes from there.
 */
export class OpensAgain extends Error {}

/**
 * A message from the press until it leaves this device: it may wait for its chat to open, for its pictures' way up, or
 * behind another one's. A Stop pressed meanwhile takes it back: sent after the Stop, it began a new reply.
 */
class Leaving {
  #left = false;
  #stopped = false;
  #end: (why: TakenBack) => void = () => undefined;
  readonly #over = new Promise<never>((_, reject) => {
    this.#end = reject;
  });

  constructor() {
    // One that left has nobody waiting here any more.
    this.#over.catch(() => undefined);
  }

  /** What it waits for here, unless a Stop comes first. */
  readonly waits = <T>(wait: Promise<T>): Promise<T> => Promise.race([wait, this.#over]);

  /** It goes now, but not after a Stop. */
  leaves(): void {
    if (this.#stopped) throw takenBack();
    this.#left = true;
  }

  /** The server did not take it: it waits here again, but not after a Stop. */
  isBack(): void {
    this.#left = false;
    if (this.#stopped) throw takenBack();
  }

  /** Takes it back, which its sender hears once `after` is over; false: it left before. */
  stop(after: Promise<unknown>): boolean {
    this.#stopped = true;
    if (this.#left) return false;
    void after.then(() => this.#end(takenBack()));
    return true;
  }
}

const takenBack = (): TakenBack =>
  new TakenBack("The chat was stopped before the message was sent.");

/** What a chat gives its sender. */
export interface SendingChat {
  readonly client: AppClient;
  readonly store: ChatStore;
  readonly folder: FolderPath | null;
  /** The program it runs on; undefined for omp. */
  readonly harness?: string | undefined;
  /**
   * What is kept here to begin the chat was written for another program (`harness`, undefined for omp). True when the
   * chat is opened on that one instead, which sends it then; false when the server has no such program.
   */
  belongsOn?(harness: string | undefined): boolean;
  /** Where what it has on its way is kept: under its id, or its pane while it has none. */
  readonly home: UnsentHome;
  readonly disposed: boolean;
  /**
   * Waits until the chat's own messages are on the screen, or it could not be opened: what it had on its way when the
   * page ended follows them. Shown before, it stood there alone for a moment, as if it had begun the chat.
   */
  whenShown?(): Promise<void>;
  /** Waits until the server takes the chat's messages; `OpensAgain` when this open of it never will. */
  whenTaken(): Promise<void>;
  prompt(message: Prompt, sendId: string): Promise<{ readonly resultFollows: boolean }>;
  /** The server no longer has the chat: opens it again; true once the message can go to it. */
  bringBack(failure: AppFailure): Promise<boolean>;
  /** The message as omp gets it, from the words as they were typed. */
  dress?(text: string): Pick<Prompt, "text" | "host">;
  /** A message may begin a reply now; what is called once it does not after all. */
  begins?(): () => void;
  /** Reads whether the chat works, and what waits in it, anew. */
  readState?(): Promise<void>;
  /** The server has a message, which is no longer kept to be sent. */
  taken?(): void;
}

/** Said as words that an earlier run of the page asked back come into the box. */
export const TAKEN_BACK = "Your unsent messages are in the message box again.";

/**
 * Messages are asked back with `asked`, which is kept until their words are here: closed before that, the page had them
 * nowhere, and neither had the chat (`MessageSender.takeBackLeft`). Returns what to call once that is over, `answered` or
 * not.
 */
function asksBack(threadId: ThreadId, asked: AskedBack): (answered: boolean) => void {
  const over = askedBack.ask(threadHome(threadId), asked);
  const through = sendingHere(asked.sendId);
  return (answered) => {
    over(answered);
    through();
  };
}

/** Whether the server refused: else it may have done what it was asked, and the answer was lost. */
const isRefused = (client: AppClient, failure: unknown): boolean =>
  !(failure instanceof LinkLost) && client.connectionState !== "closed";

/** Takes a message out of omp's queue; null when omp has delivered it already. */
export async function takeOutOfQueue(
  client: AppClient,
  threadId: ThreadId,
  asked: Extract<AskedBack, { method: "remove_queued_message" }>,
): Promise<QueuedMessage | null> {
  const { sendId, method, message, queue } = asked;
  const over = asksBack(threadId, asked);
  try {
    const result = await sendOnce(
      client,
      (once) =>
        (client.port(ChatSessionPort) as ChatSessionClient).request({
          threadId,
          method,
          params: { message, queue },
          ...(once === undefined ? {} : { sendId: once }),
        }),
      Date.now,
      "host.send-once",
      sendId,
    );
    over(true);
    if (!result.removed) return null;
    return { text: result.text, ...(result.images === undefined ? {} : { images: result.images }) };
  } catch (failure) {
    over(isRefused(client, failure));
    throw failure;
  }
}

/** How long a Stop waits for its link: one that got through later would stop a reply begun since. */
const STOP_WITHIN_MS = 60_000;

/** How often, and how many times, a Stop given up looks whether the chat rests (`takenByLostStop`). */
const LOST_STOP_EVERY_MS = 30_000;
const LOST_STOP_LOOKS = 40;

/** Asks for a Stop until its answer is here: the messages omp took out of its queue. */
async function askStop(
  client: AppClient,
  threadId: ThreadId,
  stopId: string,
  signal?: AbortSignal,
): Promise<readonly QueuedMessage[]> {
  const { steering, followUp } = await sendOnce(
    client,
    (sendId) =>
      (client.port(ChatSessionPort) as ChatSessionClient).request(
        {
          threadId,
          method: "abort_and_restore_queue",
          params: {},
          ...(sendId === undefined ? {} : { sendId }),
        },
        signal === undefined ? {} : { signal },
      ),
    Date.now,
    "host.send-once",
    stopId,
  );
  return [...steering, ...followUp];
}

/**
 * Stops the chat's reply, which says so from the press on, and returns the messages omp took out of its queue. A Stop
 * whose answer the link lost goes again as the same one (`sendOnce`): the answer holds those messages. One that was given
 * up may have arrived all the same: what it took out comes to `late` then, once the link is back.
 */
export async function stopReply(
  client: AppClient,
  store: ChatStore,
  threadId: ThreadId,
  late: (messages: readonly QueuedMessage[]) => void,
): Promise<readonly QueuedMessage[]> {
  const asked = {
    sendId: newSendId(),
    at: Date.now(),
    method: "abort_and_restore_queue",
  } as const;
  store.setStopping(true);
  store.letQueueStay(true);
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), STOP_WITHIN_MS);
  const chat = client.port(ChatSessionPort) as ChatSessionClient;
  const over = asksBack(threadId, asked);
  const ask = async (signal?: AbortSignal): Promise<readonly QueuedMessage[]> => {
    const taken = await askStop(client, threadId, asked.sendId, signal);
    over(true);
    return store.givenBack(taken);
  };
  try {
    return await ask(giveUp.signal);
  } catch (failure) {
    store.setStopping(false);
    if (!giveUp.signal.aborted) {
      over(isRefused(client, failure));
      throw failure;
    }
    if (client.hasCapability("host.send-once"))
      takenByLostStop(chat, store, threadId, ask)
        .then(
          (taken) => {
            if (taken.length > 0) late(taken);
          },
          () => undefined,
        )
        .finally(() => over(false));
    else over(true);
    throw new Error("The server did not answer.");
  } finally {
    clearTimeout(timer);
    store.letQueueStay(false);
  }
}

/**
 * What a Stop that was given up took out of omp's queue, if it arrived: the same Stop asked for again gets its answer.
 * Only while the chat rests, and no message sent here waits to go: had it not arrived, it would stop a reply begun since.
 */
async function takenByLostStop(
  chat: ChatSessionClient,
  store: ChatStore,
  threadId: ThreadId,
  ask: () => Promise<readonly QueuedMessage[]>,
): Promise<readonly QueuedMessage[]> {
  for (let looks = 0; looks < LOST_STOP_LOOKS; looks += 1) {
    // Waits for the link by itself, and is asked again when it drops.
    const { isStreaming } = await chat.request({ threadId, method: "get_state", params: {} });
    if (!isStreaming && !store.pendingDraw.sending) return ask();
    await new Promise((resolve) => setTimeout(resolve, LOST_STOP_EVERY_MS));
  }
  return [];
}

/** Whether a chat has nothing at work and nothing that waits. */
async function restsEmpty(client: AppClient, threadId: ThreadId): Promise<boolean> {
  const chat = client.port(ChatSessionPort) as ChatSessionClient;
  const { isStreaming, queuedMessages } = await chat.request({
    threadId,
    method: "get_state",
    params: {},
  });
  return !isStreaming && queuedMessages.steering.length + queuedMessages.followUp.length === 0;
}

const errorText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

export class MessageSender {
  readonly #chat: SendingChat;
  /** The sends under way here, by id: one kept from before is not begun again beside its own. */
  readonly #onTheWay = new Map<
    string,
    { readonly sent: Promise<void>; readonly leaving: Leaving }
  >();
  #resuming: Promise<void> | null = null;
  /** Notices a Stop took out of omp's queue, for the next reply (`afterStop`). */
  #notices: readonly UnsentMessage[] = [];
  readonly #stopAttending: () => void;

  constructor(chat: SendingChat) {
    this.#chat = chat;
    this.#stopAttending = unsentMessages.attend(() => chat.home);
  }

  /**
   * Sends a message: a new prompt, or while omp works, a steer (`followUp` queues it behind the turn). A prompt omp
   * refuses as busy (a turn this page did not see start, as when the chat was opened in the middle of one) is sent
   * again as a steer. One the server refuses because the chat is gone from it goes to the chat opened again
   * (`bringBack`). Settles once the server has it; a failure is the caller's, whose box gets the words back.
   */
  async send(
    text: string,
    mode: "auto" | "followUp",
    images: readonly ChatHostImage[],
  ): Promise<void> {
    const { home, folder, harness } = this.#chat;
    const message: UnsentMessage = {
      sendId: newSendId(),
      at: Date.now(),
      text,
      mode,
      images,
      folder,
      ...(harness === undefined ? {} : { harness }),
    };
    // Said before the box is emptied, which would leave the rest of a picture here.
    picturesAhead(this.#chat.client).claim(images);
    unsentMessages.keep(home, message);
    const through = beginsChat(home) ? sendingHere(message.sendId) : undefined;
    try {
      await this.#deliver(message);
    } finally {
      through?.();
    }
  }

  /** Sends what the chat had on its way when the page, or its last try to open, ended: the server takes each once. */
  resume(): void {
    this.#resuming = this.#resume();
  }

  /**
   * Stop was pressed: what has not left this device yet does not go. Each comes back as a send that failed does
   * (`TakenBack`), the newest first, as each goes in front of what its box holds.
   */
  stopped(): void {
    let before: Promise<unknown> = Promise.resolve();
    for (const { sent, leaving } of [...this.#onTheWay.values()].reverse())
      if (leaving.stop(before)) before = sent.catch(() => undefined);
  }

  /**
   * What a Stop took out of omp's queue: returns the person's own messages, for their box. The notices among them (a
   * thread's news, a wake-up) are not theirs to send, and were lost. omp begins a reply for anything queued while it
   * rests, which would undo the Stop, so they wait here, and on this device, for the next one (`replyBegan`).
   */
  afterStop(messages: readonly QueuedMessage[]): readonly QueuedMessage[] {
    const { home, folder } = this.#chat;
    const notices = messages
      .filter(({ text }) => splitAppNotice(text) !== null)
      .map(
        ({ text, images = [] }): UnsentMessage => ({
          sendId: newSendId(),
          at: Date.now(),
          text,
          mode: "auto",
          images,
          folder,
          withNextReply: true,
        }),
      );
    if (notices.length === 0) return messages;
    for (const notice of notices) unsentMessages.keep(home, notice);
    this.#setNotices([...this.#notices, ...notices]);
    return messages.filter(({ text }) => splitAppNotice(text) === null);
  }

  /** A reply of this chat began, whoever asked for it: the notices that waited for one go into it. */
  replyBegan(): void {
    const notices = this.#notices;
    if (notices.length === 0) return;
    this.#setNotices([]);
    for (const notice of notices)
      this.#deliver(notice).catch(() => {
        // It waits for the reply after this one.
        unsentMessages.keep(this.#chat.home, notice);
        this.#setNotices([...this.#notices, notice]);
      });
  }

  #setNotices(notices: readonly UnsentMessage[]): void {
    this.#notices = notices;
    this.#chat.store.setWaitingNotices(notices);
  }

  /** Whether anything of the chat is on its way. */
  get isSending(): boolean {
    return this.#onTheWay.size > 0;
  }

  /** Once nothing of the chat is on its way any more. */
  async whenSent(): Promise<void> {
    await this.#resuming;
    await Promise.allSettled([...this.#onTheWay.values()].map(({ sent }) => sent));
  }

  /**
   * What an earlier run of the page asked back and closed on before the answer: the server gives the same answer again
   * (`toBox`), or does now what did not reach it. A Stop of a while ago is asked for only in a chat that has nothing for
   * it to stop: it may not have arrived.
   */
  async takeBackLeft(
    threadId: ThreadId,
    toBox: (messages: readonly QueuedMessage[]) => void,
  ): Promise<void> {
    const { client, store } = this.#chat;
    if (!client.hasCapability("host.send-once")) return;
    const home = threadHome(threadId);
    for (const { sendId } of await askedBack.of(home)) {
      if (askedBack.isAskedHere(sendId)) continue;
      // Another window that asks has its answer by then, or is gone.
      await sentByNone(sendId);
      const asked = (await askedBack.of(home)).find((each) => each.sendId === sendId);
      if (this.#chat.disposed) return;
      if (asked === undefined || askedBack.isAskedHere(sendId)) continue;
      const age = Date.now() - asked.at;
      if (age > UNSENT_FOR_MS) askedBack.drop(sendId);
      else if (asked.method === "remove_queued_message") {
        const back = await takeOutOfQueue(client, threadId, asked);
        if (back !== null) toBox([back]);
      } else if (age < STOP_WITHIN_MS || (await restsEmpty(client, threadId))) {
        // (The chat does not say that it stops: what it was for is over, as a rule, and another turn may run.)
        const over = asksBack(threadId, asked);
        const taken = await askStop(client, threadId, sendId).catch((failure: unknown) => {
          over(isRefused(client, failure));
          throw failure;
        });
        over(true);
        const back = this.afterStop(store.givenBack(taken));
        if (back.length > 0) toBox(back);
      }
    }
  }

  dispose(): void {
    this.#stopAttending();
  }

  /** What is kept of the chat, once no other window sends it. */
  async #kept(): Promise<readonly UnsentMessage[]> {
    const { home } = this.#chat;
    const kept = await unsentMessages.of(home);
    if (kept.length === 0 || !beginsChat(home)) return kept;
    for (const { sendId } of kept) await sentByNone(sendId);
    const now = this.#chat.home;
    if (now === home) return unsentMessages.of(home);
    // The chat has its id by now, and its messages went with it; those for another program did not (`begun`).
    const { harness } = this.#chat;
    const left = (await unsentMessages.of(home)).filter((each) => each.harness !== harness);
    return [...(await unsentMessages.of(now)), ...left];
  }

  async #resume(): Promise<void> {
    const begins = beginsChat(this.#chat.home);
    const kept = await this.#kept();
    if (kept.length > 0) await this.#chat.whenShown?.();
    if (this.#chat.disposed) return;
    // Sent to a new chat on another program: never to the model and account of the one this chat has.
    const [first] = kept;
    const others = begins && kept.every(({ harness }) => harness !== this.#chat.harness);
    if (first !== undefined && others && this.#chat.belongsOn?.(first.harness) === true) return;
    const waiting = kept.filter(
      ({ sendId, withNextReply }) => withNextReply && !this.#onTheWay.has(sendId),
    );
    if (waiting.length > 0) this.#setNotices(waiting);
    for (const message of kept) {
      if (this.#chat.disposed) return;
      if (message.withNextReply || this.#onTheWay.has(message.sendId)) continue;
      if (begins && message.harness !== this.#chat.harness)
        this.#handBack(message, "this server does not have the program it was for");
      else if (Date.now() - message.at > UNSENT_FOR_MS)
        this.#giveBack(message, "It could not be sent within a day.");
      else
        this.#deliver(message, true).catch((failure: unknown) =>
          this.#giveBack(message, errorText(failure)),
        );
    }
  }

  /** A message of an earlier try that does not go: its words are the box's again, or stay kept until a box is there. */
  #giveBack(message: UnsentMessage, why: string): void {
    if (!this.#handBack(message, why)) unsentMessages.keep(this.#chat.home, message);
  }

  /** False when no box is there to take it: it stays kept where it is. */
  #handBack(message: UnsentMessage, why: string): boolean {
    const taken = this.#chat.store.giveBack({ text: message.text, images: message.images }, why);
    if (taken) unsentMessages.drop(message.sendId);
    return taken;
  }

  /** `again`: an earlier run of the app sent it, or was about to. */
  #deliver(message: UnsentMessage, again = false): Promise<void> {
    const { sendId } = message;
    const leaving = new Leaving();
    // From the press until omp took it (or it failed, or never came back): the lost-send alarm.
    const sent = timedSend(this.#chat.client, "chat message", this.#go(message, leaving, again))
      .then(
        () => {
          this.#chat.taken?.();
          unsentMessages.drop(sendId);
        },
        (failure: unknown) => {
          // Another go at this chat, or the page itself, sends it: it stays kept.
          if (failure instanceof OpensAgain || this.#chat.disposed) {
            unsentMessages.leave();
            return;
          }
          unsentMessages.drop(sendId);
          throw failure;
        },
      )
      .finally(() => this.#onTheWay.delete(sendId));
    this.#onTheWay.set(sendId, { sent, leaving });
    return sent;
  }

  async #go(message: UnsentMessage, leaving: Leaving, again: boolean): Promise<void> {
    const { working, continuing, pausedAt } = this.#chat.store.getSnapshot();
    // One sent into a running reply (omp waiting to run it again included) or a paused chat begins none.
    let letGo = working || continuing || pausedAt !== null ? undefined : this.#chat.begins?.();
    const release = (): void => {
      letGo?.();
      letGo = undefined;
    };
    let outcome: SendOutcome = "none";
    try {
      outcome = await this.#sendNow(message, leaving, release, again);
    } finally {
      if (outcome !== "began") release();
    }
  }

  async #sendNow(
    { sendId, at, text, mode, images, withNextReply }: UnsentMessage,
    leaving: Leaving,
    joining: () => void,
    again: boolean,
  ): Promise<SendOutcome> {
    const chat = this.#chat;
    const { store } = chat;
    // Whether the chat shows it already: the run of the app that sent it did not hear that it had arrived.
    const stands = (): boolean => again && store.hasSent(text, at);
    const before = again ? { sentAt: at } : {};
    const dressed = (withNextReply ? undefined : chat.dress?.(text)) ?? { text };
    const line = chat.home;
    const prompt = (more: Partial<Prompt> = {}): ReturnType<SendingChat["prompt"]> =>
      picturesAhead(chat.client).send(
        line,
        images,
        (named) => {
          leaving.leaves();
          return chat.prompt(
            { ...dressed, ...(named.length > 0 ? { images: [...named] } : {}), ...more },
            sendId,
          );
        },
        leaving.waits,
      );
    /** Sends it once the server takes the chat's messages; with the chat gone from there, once more as it is open again. */
    const ask = async (more?: Partial<Prompt>): ReturnType<SendingChat["prompt"]> => {
      const go = async (): ReturnType<SendingChat["prompt"]> => {
        await leaving.waits(Promise.all([chat.whenTaken(), store.chosen()]));
        return prompt(more);
      };
      try {
        return await go();
      } catch (failure) {
        const gone =
          failure instanceof AppFailure &&
          (failure.appError.code === "not_found" || failure.appError.code === "omp_exited");
        if (!gone) throw failure;
        leaving.isBack();
        if (!(await leaving.waits(chat.bringBack(failure)))) throw failure;
        return go();
      }
    };
    /** Sends it into the reply that runs: the queue shows it from here on. */
    const join = async (): Promise<SendOutcome> => {
      const queue = mode === "followUp" ? "followUp" : "steering";
      if (!stands()) store.addGoing({ sendId, text: dressed.text, images, queue, ...before });
      let answer: Awaited<ReturnType<typeof ask>>;
      try {
        answer = await ask({ streamingBehavior: mode === "followUp" ? "followUp" : "steer" });
      } catch (failure) {
        if (!(failure instanceof OpensAgain)) store.goingAnswered(sendId, true);
        throw failure;
      }
      // A command that was carried out waits for nothing.
      store.goingAnswered(sendId, !answer.resultFollows);
      if (store.getSnapshot().pausedAt === null) store.goingBegins(sendId, at);
      else if (!stands()) store.holdMessage(dressed.text, sendId);
      // Its reply may be over, before all that the chat shows.
      if (again || store.mayBeOver(at)) void chat.readState?.();
      return "joined";
    };
    if (store.getSnapshot().working) return join();
    // It shows at once, with the chat working: omp may take seconds to start its turn (its first turn recalls memories,
    // #2828), and on a slow link the server's answer alone can take that long, so waiting for it left nothing of the
    // message on the screen. It goes again if it started no reply or was not sent. A paused chat holds it instead (the
    // box's paused row), and a `/` command shows only once omp says a reply follows.
    const shows = !text.trimStart().startsWith("/") && !stands();
    const early = shows && store.getSnapshot().pausedAt === null;
    if (early) store.sendStarted(dressed.text, images, { at });
    // In a paused chat it waits with the queue, which shows it from Send on.
    const waits = shows && store.getSnapshot().pausedAt !== null;
    if (waits)
      store.addGoing({
        sendId,
        text: dressed.text,
        images,
        queue: mode === "followUp" ? "followUp" : "steering",
        ...before,
      });
    const takeBack = (): void => {
      if (early) store.takeBackSent();
      if (waits) store.goingAnswered(sendId, true);
    };
    // The turn's starts and ends seen so far: one seen by the time the answer comes means the message is already in the
    // chat (omp starts later turns at once).
    const asked = store.activityMark;
    const { turnsHeard } = store;
    let answer: Awaited<ReturnType<typeof ask>>;
    try {
      answer = await ask();
    } catch (failure) {
      // In a chat about to open again it stays where it is, on its way.
      if (failure instanceof OpensAgain) throw failure;
      takeBack();
      if (!(failure instanceof AppFailure) || failure.appError.code !== "agent_busy") throw failure;
      leaving.isBack();
      // A reply this page did not see start runs: the message joins it, and holds nothing in it.
      joining();
      store.markWorking();
      return join();
    }
    if (waits) store.goingAnswered(sendId);
    if (early) store.sentTaken();
    if (stands()) {
      // Its reply may be long over: only the chat's state says whether it works.
      takeBack();
      void chat.readState?.();
      return "none";
    }
    // Its reply may be over, before all that the chat shows: only the chat's state says whether it is still to come.
    if (early && (again || store.mayBeOver(at))) void chat.readState?.();
    if (early) {
      if (!answer.resultFollows) takeBack();
      else if (store.getSnapshot().pausedAt !== null) {
        // Sent before this page knew that the chat is paused: it waits, as one sent since does.
        if (store.takeBackSent()) store.holdMessage(dressed.text);
      }
    } else if (answer.resultFollows) {
      const isNext = store.activityMark.turn === asked.turn;
      // (The chat may be paused since: a command's turn that has begun by then waits for nothing. One that waits stands in
      // omp's queue in other words, told of ahead of the answer.)
      if (store.getSnapshot().pausedAt !== null) {
        const isQueued = !shows && store.activityMark.queue !== asked.queue;
        if ((shows || isNext) && !isQueued)
          store.holdMessage(dressed.text, waits ? sendId : undefined);
      } else if (store.showsSaid(text, at)) {
        // It waits in omp's queue, or stands in the chat, told of ahead of the answer.
      } else if (isNext) {
        // The chat went on meanwhile, and it begins a turn: it waits no more.
        if (waits) store.goingAnswered(sendId, true);
        store.sendStarted(dressed.text, images, { taken: true, at });
        if (store.mayBeOver(at)) void chat.readState?.();
      } else if (!shows && store.turnsHeard === turnsHeard) {
        // A command whose turn is still to come, with a message written after it in the chat's last place: a Stop in that
        // moment ended it, and its words were nowhere.
        store.addGoing({ sendId, text: dressed.text, images, queue: "steering", ...before });
        store.goingAnswered(sendId);
        store.goingBegins(sendId, at);
        if (store.mayBeOver(at)) void chat.readState?.();
      }
    }
    return answer.resultFollows ? "began" : "none";
  }
}
