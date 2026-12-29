import { type AppClient, LinkLost } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  type ThreadId,
  withAppNotice,
  withHostContext,
} from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { TakenBack } from "../perf/sends";
import { keepDraftsIn } from "./drafts";
import { fakeKeeper } from "./fakeKeeper";
import { MessageSender, OpensAgain, type SendingChat, stopReply, takeOutOfQueue } from "./sender";
import { ChatStore } from "./store";
import { askedBack, newChatHome, threadHome, type UnsentHome, unsentMessages } from "./unsent";

const chatId = "chat-1" as ThreadId;
const failure = (code: "agent_busy" | "not_found" | "omp_error") =>
  new AppFailure({ code, message: code, retryable: false });
const settle = () => new Promise((done) => setTimeout(done, 0));

interface Asked {
  readonly text: string;
  readonly sendId: string;
  readonly streamingBehavior?: string;
  readonly answer: (resultFollows?: boolean) => void;
  readonly fail: (failure: unknown) => void;
}

/** A chat whose server answers when the test says so. */
function chatOf(over: Partial<SendingChat> = {}) {
  const store = new ChatStore();
  const asked: Asked[] = [];
  const chat = {
    client: { noteSend: () => undefined, noteTrace: () => undefined } as unknown as AppClient,
    store,
    folder: "/work" as FolderPath,
    home: threadHome(chatId) as UnsentHome,
    disposed: false,
    whenTaken: async () => undefined,
    prompt: (
      { text, streamingBehavior }: { text: string; streamingBehavior?: string },
      sendId: string,
    ) =>
      new Promise<{ resultFollows: boolean }>((resolve, reject) => {
        asked.push({
          text,
          sendId,
          ...(streamingBehavior === undefined ? {} : { streamingBehavior }),
          answer: (resultFollows = true) => resolve({ resultFollows }),
          fail: reject,
        });
      }),
    bringBack: async () => false,
    ...over,
  };
  const shown = () =>
    store
      .getSnapshot()
      .entries.map((entry) => (entry as { message?: { content?: unknown } }).message?.content);
  const last = (): Asked => {
    const newest = asked.at(-1);
    if (newest === undefined) throw new Error("nothing was sent");
    return newest;
  };
  return { chat, store, asked, last, shown, sender: new MessageSender(chat) };
}
const keptIn = async (home: UnsentHome) => (await unsentMessages.of(home)).map(({ text }) => text);

describe("stopping a chat's reply", () => {
  /** A server that answers a Stop when the test says so. */
  function setUp() {
    const store = new ChatStore();
    store.markWorking();
    /** The reads of omp's state that wait for the link, and whether a reply runs when they are answered. */
    const reads: (() => void)[] = [];
    const streaming = { now: false };
    const asked: {
      sendId?: string;
      signal: AbortSignal;
      answer(): void;
      fail(why: unknown): void;
    }[] = [];
    const client = {
      hasCapability: () => true,
      port: () => ({
        request: (
          args: { sendId?: string; method: string },
          { signal = new AbortController().signal }: { signal?: AbortSignal } = {},
        ) =>
          new Promise((resolve, reject) => {
            if (args.method === "get_state") {
              reads.push(() => resolve({ isStreaming: streaming.now }));
              return;
            }
            signal.addEventListener("abort", () => reject(failure("omp_error")));
            asked.push({
              ...(args.sendId === undefined ? {} : { sendId: args.sendId }),
              signal,
              answer: () => resolve({ steering: [{ text: "queued" }], followUp: [] }),
              fail: reject,
            });
          }),
      }),
    } as unknown as AppClient;
    const label = () => store.getSnapshot().activity?.label;
    const late: string[] = [];
    const stopped = stopReply(client, store, chatId, (messages) =>
      late.push(...messages.map(({ text }) => text)),
    );
    return { store, asked, label, stopped, late, reads, streaming };
  }

  test("the chat says so from the press on; a lost answer is asked for again as the same Stop", async () => {
    const { store, asked, label, stopped } = setUp();
    expect(label()).toBe("Stopping");
    expect(store.getSnapshot().stopping).toBe(true);
    asked[0]?.fail(new LinkLost("closed"));
    await settle();
    expect(asked).toHaveLength(2);
    expect(asked[1]?.sendId).toBe(asked[0]?.sendId);
    asked[1]?.answer();
    expect((await stopped).map(({ text }) => text)).toEqual(["queued"]);
    // It says so until the reply's end comes.
    expect(label()).toBe("Stopping");
    store.apply({ kind: "event", event: { type: "agent_end", messages: [] } } as never);
    expect(label()).toBeUndefined();
  });

  test("what waits in the queue stands there until the Stop hands it over", async () => {
    const { store, asked, stopped } = setUp();
    const queue = (steering: string[]) =>
      store.apply({
        kind: "event",
        event: { type: "queue_update", steering, followUp: [], liveSteered: 0 },
      } as never);
    const shown = () => store.getSnapshot().queue.steering;
    queue(["queued"]);
    // omp empties the queue, and its reply ends, before the answer is here.
    queue([]);
    store.apply({ kind: "event", event: { type: "agent_end", messages: [] } } as never);
    expect(shown()).toEqual(["queued"]);
    asked[0]?.answer();
    await stopped;
    expect(shown()).toEqual([]);
  });

  test("a message held in a paused chat stands there no more once a Stop has given it back", async () => {
    const { store, asked, stopped } = setUp();
    store.holdMessage("queued");
    store.holdMessage("sent since");
    asked[0]?.answer();
    await stopped;
    expect(store.getSnapshot().held).toEqual(["sent since"]);
  });

  test("a Stop given up gives back what it took out of the queue once the link is back, however late", async () => {
    vi.useFakeTimers();
    try {
      const { stopped, asked, late, reads, streaming } = setUp();
      const given = expect(stopped).rejects.toThrow("The app's server did not answer.");
      await vi.advanceTimersByTimeAsync(60_000);
      await given;
      expect(reads).toHaveLength(1);
      // Another reply runs by then: the same Stop again would stop that one, had the first not arrived.
      streaming.now = true;
      reads[0]?.();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(asked).toHaveLength(1);
      streaming.now = false;
      await vi.advanceTimersByTimeAsync(60_000);
      reads[1]?.();
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toHaveLength(2);
      expect(asked[1]?.sendId).toBe(asked[0]?.sendId);
      asked[1]?.answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(late).toEqual(["queued"]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a Stop that does not get through for a minute is given up: it would stop a later reply", async () => {
    vi.useFakeTimers();
    try {
      const { label, stopped } = setUp();
      const given = expect(stopped).rejects.toThrow("The app's server did not answer.");
      await vi.advanceTimersByTimeAsync(60_000);
      await given;
      expect(label()).toBe("Working");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a page closed before the answer to what it asked back", () => {
  beforeEach(() => {
    keepDraftsIn(fakeKeeper(new Map()));
  });

  const home = threadHome(chatId);
  /** A page over a server that has an answer for each request, or none yet. */
  const page = (answers: Record<string, unknown>) => {
    const asked: { method: string; sendId?: string }[] = [];
    const client = {
      connectionState: "open",
      hasCapability: () => true,
      port: () => ({
        request: async (args: { method: string; sendId?: string }) => {
          if (args.method !== "get_state") asked.push(args);
          const answer = answers[args.method] ?? new Promise(() => undefined);
          if (answer instanceof Error) throw answer;
          return answer;
        },
      }),
    } as unknown as AppClient;
    const { sender, store } = chatOf({ client });
    const box: string[] = [];
    const opens = () =>
      sender.takeBackLeft(chatId, (messages) => box.push(...messages.map(({ text }) => text)));
    return { client, store, asked, box, opens };
  };
  const stop = (at = Date.now()) =>
    ({ sendId: `stop-${at}`, at, method: "abort_and_restore_queue" }) as const;
  const take = (at = Date.now()) =>
    ({
      sendId: `take-${at}`,
      at,
      method: "remove_queued_message",
      message: "queued",
      queue: "steering",
    }) as const;
  const answers = {
    abort_and_restore_queue: { steering: [{ text: "queued" }], followUp: [] },
    remove_queued_message: { removed: true, text: "queued" },
  };
  const state = (isStreaming: boolean, waits: string[] = []) => ({
    get_state: { isStreaming, queuedMessages: { steering: waits, followUp: [] } },
  });

  test("the next run asks for it as the same one, and has the words in its box, once", async () => {
    for (const each of [stop(), take()]) {
      askedBack.keep(home, each);
      const { asked, box, opens } = page(answers);
      await opens();
      expect(asked.map(({ method, sendId }) => [method, sendId])).toEqual([
        [each.method, each.sendId],
      ]);
      expect(box).toEqual(["queued"]);
      await opens();
      expect(asked).toHaveLength(1);
    }
  });

  test("it is kept from the press until the answer, or the server's refusal", async () => {
    const waits = page({});
    void stopReply(waits.client, waits.store, chatId, () => undefined);
    void takeOutOfQueue(waits.client, chatId, take());
    expect((await askedBack.of(home)).map(({ method }) => method)).toEqual([
      "abort_and_restore_queue",
      "remove_queued_message",
    ]);
    // This page still asks: opened again, the chat does not do so beside it.
    await waits.opens();
    expect(waits.asked).toHaveLength(2);

    for (const says of [answers, { remove_queued_message: failure("omp_error") }]) {
      const other = page(says);
      const one = { ...take(), sendId: "another" };
      await takeOutOfQueue(other.client, chatId, one).catch(() => undefined);
      expect((await askedBack.of(home)).map(({ sendId }) => sendId)).not.toContain("another");
    }
  });

  test("a Stop of a while ago does not stop what goes on or waits since", async () => {
    const old = stop(Date.now() - 10 * 60_000);
    for (const [now, box] of [
      [state(true), []],
      [state(false, ["sent since"]), []],
      [state(false), ["queued"]],
    ] as const) {
      askedBack.keep(home, old);
      const next = page({ ...answers, ...now });
      await next.opens();
      expect(next.box).toEqual(box);
    }
  });
});

describe("sending a chat's messages", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    keepDraftsIn(fakeKeeper(kept));
  });

  test("a message shows from the press on, before its chat takes any, and is kept until the server has it", async () => {
    let taken: () => void = () => undefined;
    const { sender, asked, last, shown } = chatOf({
      whenTaken: () => new Promise((resolve) => (taken = resolve)),
    });
    const sent = sender.send("hello", "auto", []);
    expect(shown()).toEqual(["hello"]);
    expect(asked).toHaveLength(0);
    expect(await keptIn(threadHome(chatId))).toEqual(["hello"]);
    taken();
    await settle();
    last().answer();
    await sent;
    expect(await keptIn(threadHome(chatId))).toEqual([]);
    expect(shown()).toEqual(["hello"]);
  });

  test("what was on its way when the page ended is shown and sent by the next one, as the same message", async () => {
    const before = chatOf();
    before.sender.send("hello", "auto", []).catch(() => undefined);
    await settle();
    const after = chatOf();
    after.sender.resume();
    await settle();
    await settle();
    expect(after.shown()).toEqual(["hello"]);
    expect(after.last().sendId).toBe(before.last().sendId);
    after.last().answer();
    await after.sender.whenSent();
    expect(await keptIn(threadHome(chatId))).toEqual([]);
  });

  test("a turn that was over before the server's answer came does not leave the chat at work, whatever omp's words for the message", async () => {
    const { store, sender, last } = chatOf({
      readState: async () =>
        store.setState(
          { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never,
          store.activityMark,
        ),
    });
    store.setPhase("live");
    const sent = sender.send("look", "auto", []);
    await settle();
    const says = (event: object) => store.apply({ kind: "event", event } as never);
    says({ type: "agent_start" });
    const message = { role: "user", content: "Look at the change.", timestamp: Date.now() };
    says({ type: "message_end", messageId: "u1", message });
    says({ type: "agent_end", messages: [] });
    says({ type: "prompt_result", agentInvoked: true, status: "completed", sessionSettled: true });
    says({ type: "session_settled" });
    last().answer();
    await sent;
    await settle();
    expect(store.getSnapshot().working).toBe(false);
  });

  test("one sent into work that ended, and stopped before the server's answer, has the chat's state read", async () => {
    let reads = 0;
    const { store, sender, last } = chatOf({
      readState: async () => {
        reads += 1;
      },
    });
    store.setPhase("live");
    store.markWorking();
    const sent = sender.send("look", "auto", []);
    await settle();
    const says = (event: object) => store.apply({ kind: "event", event } as never);
    says({ type: "agent_end", messages: [], isTerminal: true });
    says({ type: "thinking_level_changed", thinkingLevel: "low" });
    says({ type: "prompt_result", requestId: "r1", agentInvoked: true, status: "aborted" });
    last().answer();
    await sent;
    expect(reads).toBe(1);
  });

  test("one whose answer came from the next server has the chat's state read: its turn may be over, or taken from it", async () => {
    for (const lost of [true, false]) {
      let reads = 0;
      const { store, sender, last } = chatOf({
        readState: async () => {
          reads += 1;
        },
      });
      store.setPhase("live");
      store.markWorking();
      const sent = sender.send("look", "auto", []);
      await settle();
      if (lost) store.newsLost();
      const rests = { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never;
      store.setState(rests, store.activityMark);
      await settle();
      last().answer();
      await sent;
      expect(reads).toBe(lost ? 1 : 0);
    }
  });

  test("one that arrived unheard and stands in the chat is not shown twice; the chat works only if its state says so", async () => {
    const open = { kind: "note", title: "Pears" };
    for (const said of ["hello", withHostContext("hello", "notes", open)])
      for (const readLater of [false, true])
        for (const isStreaming of [false, true]) {
          const before = chatOf();
          before.sender.send("hello", "auto", []).catch(() => undefined);
          await settle();
          const after = chatOf({
            readState: async () =>
              after.store.setState(
                {
                  model: undefined,
                  thinkingLevel: undefined,
                  queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
                  isStreaming,
                },
                after.store.activityMark,
              ),
          });
          const readFile = (): void =>
            after.store.setWindow(
              [
                {
                  type: "message",
                  id: "said",
                  parentId: null,
                  timestamp: new Date().toISOString(),
                  message: { role: "user", content: said, timestamp: Date.now() },
                } as SessionEntry,
              ],
              false,
            );
          if (!readLater) readFile();
          after.sender.resume();
          await settle();
          await settle();
          expect(after.shown()).toEqual([readLater ? "hello" : said]);
          if (readLater) readFile();
          after.last().answer();
          await after.sender.whenSent();
          expect(after.last().sendId).toBe(before.last().sendId);
          expect(await keptIn(threadHome(chatId))).toEqual([]);
          expect([after.shown(), after.store.getSnapshot().working]).toEqual([[said], isStreaming]);
        }
  });

  test.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])(
    "one that arrived unheard, with more said after it than the chat's newest part holds, is not shown at its end (still at work: %s, read later: %s)",
    async (isStreaming, readLater) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        chatOf()
          .sender.send("hello", "auto", [])
          .catch(() => undefined);
        await settle();
        const rests = {
          model: undefined,
          thinkingLevel: undefined,
          queuedMessages: { steering: [], followUp: [], liveSteered: 0 },
          isStreaming,
        };
        vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
        const after = chatOf({
          readState: async () => after.store.setState(rests, after.store.activityMark),
        });
        const readFile = (): void =>
          after.store.setWindow(
            [
              {
                type: "message",
                id: "later",
                parentId: "said",
                timestamp: new Date().toISOString(),
                message: { role: "user", content: "thanks", timestamp: Date.now() - 60 * 60_000 },
              } as SessionEntry,
            ],
            true,
            true,
          );
        if (!readLater) readFile();
        after.sender.resume();
        await settle();
        await settle();
        expect(after.shown().at(-1)).toBe("hello");
        after.store.setPhase("live");
        after.last().answer();
        await after.sender.whenSent();
        if (readLater) readFile();
        expect([after.shown(), after.store.getSnapshot().working]).toEqual([
          ["thanks"],
          isStreaming,
        ]);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  test("one the server took is left with the chat before it is let go of, and beside one still unsent each shows once", async () => {
    const left: unknown[] = [];
    const before = chatOf({
      taken: () => void left.push(JSON.parse(JSON.stringify(before.store.left))),
    });
    const taken = before.sender.send("taken", "auto", []);
    await settle();
    expect(left).toEqual([]);
    before.last().answer();
    await taken;
    expect(left).toHaveLength(1);
    // Sent offline into the reply, and the app ended.
    before.sender.send("offline", "auto", []).catch(() => undefined);
    await settle();
    expect(await keptIn(threadHome(chatId))).toEqual(["offline"]);

    const after = chatOf();
    after.store.takeUp(before.store.left as never, [], false);
    after.sender.resume();
    await settle();
    await settle();
    const waits = () => after.store.getSnapshot().going.map(({ text }) => text);
    expect([after.shown(), waits()]).toEqual([["taken"], ["offline"]]);
    expect(after.asked.map(({ text }) => text)).toEqual(["offline"]);
  });

  test("one left with the chat, the app ended before it was let go of: it is asked for once more and shown once", async () => {
    const before = chatOf();
    before.sender.send("hello", "auto", []).catch(() => undefined);
    await settle();
    before.store.sentTaken();
    const after = chatOf();
    after.store.takeUp(before.store.left as never, [], false);
    after.sender.resume();
    await settle();
    await settle();
    expect(after.last().sendId).toBe(before.last().sendId);
    after.last().answer();
    await after.sender.whenSent();
    expect([after.shown(), after.store.getSnapshot().going]).toEqual([["hello"], []]);
    expect(await keptIn(threadHome(chatId))).toEqual([]);
  });

  test("the first message of a new chat is sent by one window: another takes it up only once that one is gone", async () => {
    const home = newChatHome("two-windows");
    const one = chatOf({ home });
    one.sender.send("hello", "auto", []).catch(() => undefined);
    await settle();
    const other = chatOf({ home });
    other.sender.resume();
    await settle();
    await settle();
    expect(other.asked).toEqual([]);
    // The first window's chat has it.
    one.last().answer();
    await other.sender.whenSent();
    expect([other.asked, await keptIn(home)]).toEqual([[], []]);
    // One that ends before it is through leaves it to the other.
    const ends = chatOf({ home });
    ends.sender.send("again", "auto", []).catch(() => undefined);
    await settle();
    const next = chatOf({ home });
    next.sender.resume();
    await settle();
    ends.last().fail(new OpensAgain());
    await vi.waitFor(() => expect(next.last().text).toBe("again"));
    next.last().answer();
    await next.sender.whenSent();
  });

  test("what was on its way shows once the chat's own messages are there, not alone before them", async () => {
    const first = chatOf();
    void first.sender.send("on its way", "auto", []);
    await settle();
    const read = Promise.withResolvers<void>();
    const next = chatOf({ whenShown: () => read.promise });
    next.sender.resume();
    await settle();
    expect(next.shown()).toEqual([]);
    read.resolve();
    await settle();
    expect(next.shown()).toEqual(["on its way"]);
    expect(next.last().text).toBe("on its way");
  });

  test("the first words of a chat on another program are never sent to omp", async () => {
    const home = newChatHome("other-program");
    const before = chatOf({ home, harness: "echo" });
    before.sender.send("hello", "auto", []).catch(() => undefined);
    await settle();
    before.last().fail(new OpensAgain());
    await settle();
    // Loaded again with a server that has the program: the chat is opened on it, and sends them there.
    const wanted: (string | undefined)[] = [];
    const onOmp = chatOf({ home, belongsOn: (harness) => wanted.push(harness) > 0 });
    onOmp.sender.resume();
    await onOmp.sender.whenSent();
    expect([wanted, onOmp.asked, await keptIn(home)]).toEqual([["echo"], [], ["hello"]]);
    // With one that lost it: they go back to the box.
    const back: string[] = [];
    const without = chatOf({ home, belongsOn: () => false });
    without.store.onSendDropped(({ text }) => back.push(text));
    without.sender.resume();
    await without.sender.whenSent();
    expect([back, without.asked]).toEqual([["hello"], []]);
  });

  test("a chat that opens again leaves the message to the next go at it, still shown; nobody is told it failed", async () => {
    const { sender, shown } = chatOf({
      home: newChatHome("pane"),
      whenTaken: async () => {
        throw new OpensAgain();
      },
    });
    let left = 0;
    const stop = unsentMessages.onLeft(() => (left += 1));
    await sender.send("hello", "auto", []);
    stop();
    expect(left).toBe(1);
    expect(shown()).toEqual(["hello"]);
    expect(await keptIn(newChatHome("pane"))).toEqual(["hello"]);
  });

  test("one the server refuses leaves the chat and is its sender's to put back; it is not sent again later", async () => {
    const { sender, last, shown } = chatOf();
    const sent = sender.send("hello", "auto", []);
    await settle();
    last().fail(failure("omp_error"));
    await expect(sent).rejects.toThrow("omp_error");
    expect(shown()).toEqual([]);
    expect(await keptIn(threadHome(chatId))).toEqual([]);
  });

  test("one kept from before that is refused goes to the box when there is one, and else stays kept", async () => {
    const before = chatOf();
    before.sender.send("hello", "auto", []).catch(() => undefined);
    await settle();
    for (const boxes of [0, 1]) {
      const { sender, store, last } = chatOf();
      const back: string[] = [];
      if (boxes > 0) store.onSendDropped(({ text }) => back.push(text));
      sender.resume();
      await settle();
      await settle();
      last().fail(failure("omp_error"));
      await sender.whenSent();
      await settle();
      expect(back).toEqual(boxes > 0 ? ["hello"] : []);
      expect(await keptIn(threadHome(chatId))).toEqual(boxes > 0 ? [] : ["hello"]);
    }
  });

  test("a Stop takes back what has not left yet, the newest first; none of it goes afterwards", async () => {
    let opened = (): void => undefined;
    const { sender, store, asked, shown } = chatOf({
      whenTaken: () => new Promise((resolve) => (opened = resolve)),
    });
    const back: string[] = [];
    const send = (text: string, mode: "auto" | "followUp") =>
      sender.send(text, mode, []).catch((why: unknown) => {
        expect(why).toBeInstanceOf(TakenBack);
        back.push(text);
      });
    const sent = [send("first", "auto"), send("second", "auto"), send("third", "followUp")];
    expect(shown()).toEqual(["first"]);
    expect(store.getSnapshot().going.map(({ text }) => text)).toEqual(["second", "third"]);
    sender.stopped();
    await Promise.all(sent);
    expect(back).toEqual(["third", "second", "first"]);
    expect(shown()).toEqual([]);
    expect(store.getSnapshot().going).toEqual([]);
    expect(store.getSnapshot().working).toBe(false);
    opened();
    await settle();
    expect(asked).toEqual([]);
    expect(await keptIn(threadHome(chatId))).toEqual([]);
    // What is written after the Stop goes as ever.
    const after = sender.send("after", "auto", []);
    opened();
    await settle();
    expect(asked.map(({ text }) => text)).toEqual(["after"]);
    asked[0]?.answer();
    await after;
  });

  test("a Stop leaves a message that has gone to the server, but one refused after it does not go once more", async () => {
    const bringBack = vi.fn(async () => true);
    const { sender, asked, last, store } = chatOf({ bringBack });
    const taken = sender.send("taken", "auto", []);
    await settle();
    sender.stopped();
    last().answer();
    await taken;
    for (const code of ["agent_busy", "not_found"] as const) {
      store.takeBackSent();
      const refused = expect(sender.send(code, "auto", [])).rejects.toBeInstanceOf(TakenBack);
      await settle();
      const tries = asked.length;
      sender.stopped();
      last().fail(failure(code));
      await refused;
      expect(asked).toHaveLength(tries);
    }
    expect(bringBack).not.toHaveBeenCalled();
  });

  test("a Stop gives back what you wrote; a notice stays in the queue, also after a restart, and goes into the next reply", async () => {
    const notice = withAppNotice("thread", "Builder: done");
    const before = chatOf();
    const own = before.sender.afterStop([{ text: "mine" }, { text: notice }]);
    expect(own.map(({ text }) => text)).toEqual(["mine"]);
    expect(before.store.getSnapshot().queue.followUp).toEqual([notice]);
    await settle();
    expect(before.asked).toHaveLength(0);

    const { sender, store, asked, last } = chatOf({
      dress: (text) => ({ text: `dressed ${text}` }),
    });
    sender.resume();
    await settle();
    await settle();
    expect(asked).toHaveLength(0);
    expect(store.getSnapshot().queue.followUp).toEqual([notice]);
    store.markWorking();
    sender.replyBegan();
    await settle();
    expect(last()).toMatchObject({ text: notice, streamingBehavior: "steer" });
    expect(store.getSnapshot().queue.followUp).toEqual([]);
    // The line drops before the server has it: the reply after this one takes it, as the same message.
    last().fail(failure("omp_error"));
    await settle();
    expect(store.getSnapshot().queue.followUp).toEqual([notice]);
    sender.replyBegan();
    await settle();
    expect(asked).toHaveLength(2);
    expect(last().sendId).toBe(asked[0]?.sendId);
    last().answer();
    await settle();
    expect(await keptIn(threadHome(chatId))).toEqual([]);
  });

  test("a message leaves once omp has answered what was picked before it, also when omp refused", async () => {
    const { store, asked, shown, sender } = chatOf();
    const model = Promise.withResolvers<void>();
    const plans = Promise.withResolvers<void>();
    const picked = [
      store.choose({ model: { provider: "made", id: "big", name: "Big" } }, () => model.promise),
      store.choose({ plans: true }, () => plans.promise),
    ];
    void sender.send("with the big one", "auto", []);
    // Picked behind it: not its.
    const later = store.choose({ thinkingLevel: "high" }, () => new Promise(() => {}));
    await settle();
    expect(shown()).toEqual(["with the big one"]);
    expect(asked).toHaveLength(0);
    model.resolve();
    await settle();
    expect(asked).toHaveLength(0);
    plans.reject(new Error("A goal is active."));
    await Promise.allSettled(picked);
    await settle();
    expect(asked.map(({ text }) => text)).toEqual(["with the big one"]);
    void later;
  });

  test("into a running reply it is a steer, in the queue from the press on; behind the reply, a follow-up", async () => {
    const { sender, store, asked } = chatOf();
    store.markWorking();
    const steer = sender.send("also", "auto", []);
    const later = sender.send("then", "followUp", []);
    expect(store.getSnapshot().going.map(({ text, queue }) => `${queue}: ${text}`)).toEqual([
      "steering: also",
      "followUp: then",
    ]);
    await settle();
    expect(asked.map(({ text, streamingBehavior }) => `${streamingBehavior}: ${text}`)).toEqual([
      "steer: also",
      "followUp: then",
    ]);
    for (const each of asked) each.answer();
    await Promise.all([steer, later]);
  });

  test("a reply this page did not know of takes it in: the message moves to the queue, sent as the same one", async () => {
    const { sender, store, asked, last, shown } = chatOf();
    const sent = sender.send("hello", "auto", []);
    await settle();
    last().fail(failure("agent_busy"));
    await settle();
    await settle();
    expect(shown()).toEqual([]);
    expect(store.getSnapshot().going.map(({ text }) => text)).toEqual(["hello"]);
    expect(last().streamingBehavior).toBe("steer");
    expect(asked[0]?.sendId).toBe(last().sendId);
    last().answer();
    await sent;
  });

  test("a chat gone from the server is opened again and gets the message, which stays on the screen", async () => {
    const { sender, asked, last, shown } = chatOf({ bringBack: async () => true });
    const sent = sender.send("hello", "auto", []);
    await settle();
    last().fail(failure("not_found"));
    await settle();
    await settle();
    expect(asked).toHaveLength(2);
    expect(shown()).toEqual(["hello"]);
    last().answer();
    await sent;
  });

  test("so does one for a reply that ended with the server: it stays in the queue until the chat has it", async () => {
    const { sender, store, asked, last } = chatOf({ bringBack: async () => true });
    store.markWorking();
    const sent = sender.send("also", "auto", []);
    await settle();
    last().fail(failure("not_found"));
    await settle();
    await settle();
    expect(store.getSnapshot().going.map(({ text }) => text)).toEqual(["also"]);
    expect(asked.map(({ sendId }) => sendId)).toEqual([last().sendId, last().sendId]);
    expect(last().streamingBehavior).toBe("steer");
    last().answer();
    await sent;
  });

  test("in a paused chat it waits with the queue from Send on, and the pause counts none that stands there", async () => {
    const { sender, store, last, shown } = chatOf();
    const paused = (steering: readonly string[]) =>
      store.setState(
        { queuedMessages: { steering, followUp: [], liveSteered: 0 }, pausedAt: 1 } as never,
        store.activityMark,
      );
    paused([]);
    const sent = sender.send("hello", "auto", []);
    await settle();
    expect(store.getSnapshot().going.map(({ text }) => text)).toEqual(["hello"]);
    expect(shown()).toEqual([]);
    paused(["hello"]);
    last().answer();
    await sent;
    const { going, queue, held } = store.getSnapshot();
    expect([going, queue.steering, held]).toEqual([[], ["hello"], []]);
  });

  test("a command stopped before its turn is back in the box, also with a message written right after it", async () => {
    vi.useFakeTimers();
    try {
      for (const begun of [false, true]) {
        const { store, sender, asked } = chatOf();
        const back: string[] = [];
        store.onNoBox = ({ text }) => back.push(text);
        const waits = () => store.getSnapshot().going.map(({ text }) => text);
        const says = (event: object) => store.apply({ kind: "event", event } as never);
        store.setPhase("live");
        const command = sender.send("/review", "auto", []);
        const message = sender.send("and the tests", "auto", []);
        await vi.advanceTimersByTimeAsync(0);
        if (begun) says({ type: "agent_start" });
        asked[0]?.answer();
        await command;
        // One that has begun stands in the chat.
        expect(waits()).toEqual(begun ? [] : ["/review"]);
        asked[1]?.fail(failure("omp_error"));
        await expect(message).rejects.toThrow();
        says({
          type: "prompt_result",
          agentInvoked: true,
          status: "aborted",
          sessionSettled: true,
        });
        says({ type: "session_settled" });
        await vi.advanceTimersByTimeAsync(5_000);
        expect([waits(), back]).toEqual([[], begun ? [] : ["/review"]]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  test("Retry whose turn failed again is over: it is not put in the box, also with a message written right after it", async () => {
    vi.useFakeTimers();
    try {
      const { store, sender, asked } = chatOf();
      const back: string[] = [];
      store.onNoBox = ({ text }) => back.push(text);
      const waits = () => store.getSnapshot().going.map(({ text }) => text);
      const says = (event: object) => store.apply({ kind: "event", event } as never);
      store.setPhase("live");
      const retry = sender.send("/retry", "auto", []);
      const message = sender.send("and the tests", "auto", []);
      await vi.advanceTimersByTimeAsync(0);
      asked[0]?.answer();
      await retry;
      asked[1]?.fail(failure("agent_busy"));
      await vi.advanceTimersByTimeAsync(0);
      asked[2]?.answer();
      await message;
      says({ type: "agent_start" });
      expect(waits()).not.toContain("/retry");
      says({ type: "agent_end", messages: [] });
      says({ type: "prompt_result", agentInvoked: true, status: "error", sessionSettled: true });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(back).not.toContain("/retry");
    } finally {
      vi.useRealTimers();
    }
  });

  test("a command sent into a reply is carried out at once: nothing of it waits, also in a chat paused since", async () => {
    const { sender, store, last } = chatOf();
    store.markWorking();
    const sent = sender.send("/compact", "auto", []);
    await settle();
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: true, pausedAt: 1 } as never,
      store.activityMark,
    );
    last().answer(false);
    await sent;
    expect([store.getSnapshot().held, store.getSnapshot().going]).toEqual([[], []]);
  });

  test("a command whose turn has begun waits for nothing, in a chat paused before the server's answer", async () => {
    const { sender, store, last } = chatOf();
    store.setPhase("live");
    const sent = sender.send("/review", "auto", []);
    await settle();
    store.apply({ kind: "event", event: { type: "agent_start" } } as never);
    store.apply({ kind: "event", event: { type: "pause_changed", pausedAt: 1 } } as never);
    last().answer();
    await sent;
    expect(store.getSnapshot().held).toEqual([]);
  });

  test("a command told in the queue before the server's answer waits there, and does not work", async () => {
    const { sender, store, last, shown } = chatOf();
    store.setPhase("live");
    const sent = sender.send("/review", "auto", []);
    await settle();
    const queue = { type: "queue_update", steering: ["/review"], followUp: [], liveSteered: 0 };
    store.apply({ kind: "event", event: queue } as never);
    last().answer();
    await sent;
    expect([shown(), store.getSnapshot().working]).toEqual([[], false]);
    expect(store.getSnapshot().queue.steering).toHaveLength(1);
  });

  test("a command stopped before the server's answer is back in the box", async () => {
    const back: string[] = [];
    const { sender, store, last } = chatOf({
      readState: async () => {
        store.setState(
          { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never,
          store.activityMark,
        );
        if (store.windowAsked()()) store.setWindow([], false, true);
      },
    });
    store.onSendDropped(({ text }) => back.push(text));
    store.setPhase("live");
    const sent = sender.send("/review", "auto", []);
    await settle();
    const event = { type: "prompt_result", requestId: "r1", agentInvoked: true, status: "aborted" };
    store.apply({ kind: "event", event: { ...event, sessionSettled: true } } as never);
    last().answer();
    await sent;
    await settle();
    expect([back, store.getSnapshot().working]).toEqual([["/review"], false]);
  });

  test("a chat found paused holds it; a command shows only once a reply follows it", async () => {
    const { sender, store, last, shown } = chatOf();
    const sent = sender.send("hello", "auto", []);
    await settle();
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, pausedAt: 1 } as never,
      store.activityMark,
    );
    last().answer();
    await sent;
    expect(shown()).toEqual([]);
    expect(store.getSnapshot().held).toEqual(["hello"]);

    const other = chatOf();
    const command = other.sender.send("/compact", "auto", []);
    expect(other.shown()).toEqual([]);
    await settle();
    other.last().answer(false);
    await command;
    expect(other.shown()).toEqual([]);
  });
});
