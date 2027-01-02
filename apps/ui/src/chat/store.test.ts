import { type ChatSessionEvent, withAppNotice } from "@omp-app/contracts";
import type { AssistantMessage, SessionEntry } from "@omp-app/contracts/chat";
import { noModelOf, noModelWords, signedOutWords } from "@omp-app/contracts/chat-host";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildRows, toolResults } from "./rows";
import { applyDelta, ChatStore } from "./store";

const T = 1_790_000_000_000;

function assistant(content: AssistantMessage["content"], timestamp = T): AssistantMessage {
  return {
    role: "assistant",
    content,
    api: "openai-completions",
    provider: "fake",
    model: "fake-model",
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "stop",
    timestamp,
  } as AssistantMessage;
}

/** One chat-host event as the server delivers it. */
function event(value: Record<string, unknown>): ChatSessionEvent {
  return { kind: "event", event: value } as unknown as ChatSessionEvent;
}

function fileEntry(id: string, message: Record<string, unknown>): SessionEntry {
  return {
    type: "message",
    id,
    parentId: null,
    timestamp: new Date(T).toISOString(),
    message,
  } as unknown as SessionEntry;
}

describe("ChatStore", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("under a reply that failed nothing says omp thinks, until it is tried again", () => {
    const store = new ChatStore();
    const thinks = () => {
      vi.runAllTimers();
      return buildRows(store.getSnapshot()).some(({ kind }) => kind === "working");
    };
    const fails = (at: number) => ({
      ...assistant([], at),
      stopReason: "error",
      errorMessage: "503",
    });
    const said = fileEntry("u1", { role: "user", content: "go", timestamp: T });
    store.setWindow([said], false);
    store.apply(event({ type: "agent_start" }));
    expect(thinks()).toBe(true);
    store.apply(event({ type: "message_end", messageId: "a1", message: fails(T + 1) }));
    expect(thinks()).toBe(false);
    store.apply(event({ type: "auto_retry_start", attempt: 1, maxAttempts: 1, delayMs: 2 }));
    expect(thinks()).toBe(true);
    store.apply(event({ type: "message_end", messageId: "a2", message: fails(T + 2) }));
    expect(thinks()).toBe(false);
    store.apply(event({ type: "agent_end", messages: [] }));
    // Retry.
    store.apply(event({ type: "agent_start" }));
    expect(thinks()).toBe(true);
    store.dispose();
  });

  test("a reply cut off as the app started anew stands above what the chat is told then", () => {
    const store = new ChatStore();
    const half = assistant([{ type: "text", text: "Half of" }], T + 5);
    const said = { role: "user", content: "go", timestamp: T };
    const tells = (role: object, id: string) =>
      store.apply(event({ type: "message_end", messageId: id, message: role }), true);
    store.setWindow([fileEntry("u1", said)], false);
    store.apply(event({ type: "message_start", messageId: "a1", message: half }));
    const shown = () => buildRows(store.getSnapshot()).flatMap(({ key }) => key);
    const [asked, reply] = shown();

    // The new program's run. What it tells again from before the reply changes nothing.
    store.apply(event({ type: "agent_start" }), true);
    tells(said, "u1");
    expect(shown().slice(0, 2)).toEqual([asked, reply]);
    tells({ role: "user", content: "The chat was started again", timestamp: T + 9 }, "n1");
    vi.runAllTimers();
    expect(shown().slice(0, 3)).toEqual([asked, reply, `m:user:${T + 9}`]);
    // The file's copy takes its place.
    const ended = { ...half, stopReason: "aborted" };
    const note = { role: "user", content: "The chat was started again", timestamp: T + 9 };
    store.extendWindow("u1", [
      fileEntry("a1", ended as unknown as Record<string, unknown>),
      fileEntry("n1", note),
    ]);
    expect(store.getSnapshot().entries.map(({ id }) => id)).toEqual(["u1", "a1", "n1"]);
    store.dispose();
  });

  test("what is chosen after a message was sent stands below it from the start, one chosen before above it", () => {
    const store = new ChatStore();
    const choice = (id: string, time: number): SessionEntry =>
      ({
        type: "thinking_level_change",
        id,
        parentId: null,
        timestamp: new Date(time).toISOString(),
        thinkingLevel: "high",
      }) as unknown as SessionEntry;
    const said = fileEntry("u1", { role: "user", content: "hi", timestamp: T });
    const ids = (): string[] => store.getSnapshot().entries.map(({ id }) => id.split("-")[0] ?? id);
    store.setWindow([said, choice("c1", T + 1)], false);
    store.sendStarted("go on", []);
    // This device's clock may be ahead: the time of the message shown since Send says nothing.
    store.extendWindow("c1", [choice("c2", T + 9)]);
    expect(ids()).toEqual(["u1", "c1", "live", "c2"]);
    store.extendWindow("c2", []);
    expect(ids()).toEqual(["u1", "c1", "live", "c2"]);
    store.dispose();
  });

  test.each([
    // omp's file has a notice's own time; what the app left in a chat has an id, whatever time the file says.
    ["with its time", { source: "job" }, T + 5],
    ["with its id", { source: "later-chat", id: "n1" }, T + 9],
  ])(
    "a notice shown from its event stands once, in the same row, when the file has it %s",
    (_, details, written) => {
      const said = { customType: "app-notice", content: "News", display: true, details };
      const asked = fileEntry("u1", { role: "user", content: "go", timestamp: T });
      const timestamp = new Date(written).toISOString();
      const kept = { type: "custom_message", id: "c1", parentId: "u1", timestamp, ...said };
      const message = { role: "custom", timestamp: T + 5, ...said };
      const news = event({ type: "message_end", messageId: "m1", message });
      const keys = (store: ChatStore): string[] =>
        buildRows(store.getSnapshot()).map((row) => row.key);

      const store = new ChatStore();
      store.setWindow([asked], false);
      store.apply(news);
      const shown = keys(store);
      expect(shown).toHaveLength(2);
      store.setWindow([asked, kept as unknown as SessionEntry], false, true);
      expect(keys(store)).toEqual(shown);
      // And told again, as a server does to a page that joins late.
      store.apply(news);
      expect(keys(store)).toEqual(shown);
    },
  );

  describe("a reply whose end the link lost", () => {
    const idle = { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never;
    const asked = fileEntry("u1", { role: "user", content: "go", timestamp: T - 1 });
    const whole = fileEntry("a1", assistant([{ type: "text", text: "All of it" }]) as never);
    const later = fileEntry("u2", { role: "user", content: "and then?", timestamp: T + 9 });
    /** The chat as the link left it: half a reply shown, omp at work. */
    const halfway = (): ChatStore => {
      const store = new ChatStore();
      store.setWindow([asked], false);
      store.apply(event({ type: "agent_start" }));
      const half = assistant([{ type: "text", text: "All" }]);
      store.apply(event({ type: "message_start", messageId: "m1", message: half }));
      return store;
    };

    test("the file's whole copy takes the half one's place, whichever of the file and omp's state comes first", () => {
      const fileFirst = halfway();
      fileFirst.setWindow([asked, whole], false, true);
      expect(fileFirst.getSnapshot().stream).toBeNull();
      const stateFirst = halfway();
      stateFirst.setState(idle, stateFirst.activityMark);
      // Until the file is read the half one stays, no longer as one being written: the text does not go and come back.
      expect(stateFirst.getSnapshot().stream).not.toBeNull();
      expect(stateFirst.getSnapshot().streamDone).toBe(true);
      stateFirst.setWindow([asked, whole], false, true);
      expect(stateFirst.getSnapshot().stream).toBeNull();
    });

    test("a window that begins after the reply takes it away once omp says it is idle", () => {
      const store = halfway();
      store.setWindow([later], true, true);
      expect(store.getSnapshot().stream).not.toBeNull();
      store.setState(idle, store.activityMark);
      expect(store.getSnapshot().stream).toBeNull();
    });

    test("a reply still being written stays as it is through a read of the file and the state", () => {
      const store = halfway();
      store.setWindow([asked], false, true);
      store.setState({ ...(idle as object), isStreaming: true } as never, store.activityMark);
      expect(store.getSnapshot().stream).not.toBeNull();
      expect(store.getSnapshot().streamDone).toBe(false);
    });
  });

  test("a reply streamed as deltas shows its text at the next frame, and its end commits it as an entry", () => {
    const store = new ChatStore();
    store.apply(event({ type: "message_start", messageId: "msg-1", message: assistant([]) }));
    store.apply(
      event({
        type: "message_update",
        messageId: "msg-1",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_start", contentIndex: 0 },
      }),
    );
    store.apply(
      event({
        type: "message_update",
        messageId: "msg-1",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "Hello" },
      }),
    );
    store.apply(
      event({
        type: "message_update",
        messageId: "msg-1",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: " there" },
      }),
    );
    // Streaming updates wait for the frame.
    expect(store.getSnapshot().stream?.content).toEqual([]);
    vi.advanceTimersToNextFrame();
    expect(store.getSnapshot().stream?.content).toEqual([{ type: "text", text: "Hello there" }]);

    const final = assistant([{ type: "text", text: "Hello there." }]);
    store.apply(event({ type: "message_end", messageId: "msg-1", message: final }));
    const snapshot = store.getSnapshot();
    expect(snapshot.stream).toBeNull();
    expect(snapshot.entries).toHaveLength(1);
    expect(snapshot.entries[0]).toMatchObject({ type: "message", message: final });
  });

  test("a change that is not streaming is shown at once, together with the streaming update still waiting", () => {
    const store = new ChatStore();
    store.apply(event({ type: "message_start", messageId: "msg-1", message: assistant([]) }));
    store.apply(
      event({
        type: "message_update",
        messageId: "msg-1",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_start", contentIndex: 0 },
      }),
    );
    store.apply(
      event({
        type: "tool_execution_start",
        toolCallId: "call-1",
        toolName: "bash",
        args: { command: "ls" },
      }),
    );
    const snapshot = store.getSnapshot();
    expect(snapshot.stream?.content).toEqual([{ type: "text", text: "" }]);
    expect([...snapshot.activeTools.keys()]).toEqual(["call-1"]);
  });

  test("events the server replays at the open are drawn together at the next frame; a live one at once", () => {
    const store = new ChatStore();
    let heard = 0;
    store.subscribe(() => {
      heard += 1;
    });
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T };
    store.apply(event({ type: "agent_start" }), true);
    store.apply(event({ type: "message_end", messageId: "msg-1", message: user }), true);
    store.apply(event({ type: "agent_end", messages: [] }), true);
    expect(heard).toBe(0);
    vi.advanceTimersToNextFrame();
    expect(heard).toBe(1);
    expect(store.getSnapshot().entries).toHaveLength(1);
    expect(store.getSnapshot().working).toBe(false);

    store.apply(event({ type: "agent_start" }));
    expect(heard).toBe(2);
    expect(store.getSnapshot().working).toBe(true);
  });

  test("a window that takes the newest rows off the screen is reported; one that keeps them, or their file copies, is not", () => {
    const store = new ChatStore();
    const heard: { lost: number; before: number; after: number }[] = [];
    store.onTailLost = (lost) => heard.push(lost);
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T + 1 };
    const reply = assistant([], T + 2);
    store.setWindow([fileEntry("o1", { ...user, timestamp: T }), fileEntry("u1", user)], false);
    // The reply came by events, then the file's copy took its place: nothing lost.
    store.apply(event({ type: "message_end", messageId: "msg-2", message: reply }));
    store.setWindow(
      [
        fileEntry("o1", { ...user, timestamp: T }),
        fileEntry("u1", user),
        fileEntry("a2", { ...reply }),
      ],
      false,
      true,
    );
    // The window read again with the newest message: nothing lost either.
    expect(store.extendWindow("a2", [])).toBe(true);
    expect(heard).toEqual([]);
    // An older window put in place of it: the question and the reply went from the screen.
    store.setWindow([fileEntry("o1", { ...user, timestamp: T })], false);
    expect(heard).toEqual([{ lost: 2, before: 3, after: 1, window: 1, liveKept: 0 }]);
    // The chat went on past what is shown (a copy kept from yesterday): its newest messages take that one's place.
    store.setWindow([fileEntry("n1", { ...user, timestamp: T + 9_000 })], true);
    expect(heard).toHaveLength(1);
  });

  test("the chat's opening says how many messages came since the copy shown, once", () => {
    const store = new ChatStore();
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T };
    const landed = () => store.getSnapshot().landed;
    // The copy the device kept.
    store.setWindow([fileEntry("u1", user)], false);
    expect(landed()).toBeNull();
    const again = new ChatStore();
    again.setWindow([fileEntry("u1", user)], false);
    again.extendWindow("u1", []);
    expect(again.getSnapshot().landed).toBe(0);
    store.extendWindow("u1", [fileEntry("a2", { ...assistant([], T + 1) }), fileEntry("u3", user)]);
    expect(landed()).toBe(2);
    // A turn's end read later is no opening.
    store.extendWindow("u3", []);
    expect(landed()).toBe(2);
  });

  test("a message the file already holds is not added again when the live stream ends it", () => {
    const store = new ChatStore();
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T };
    store.setWindow([fileEntry("u1", user)], false);
    store.apply(event({ type: "message_end", messageId: "msg-1", message: user }));
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual(["u1"]);
  });

  test("a turn's end read back before omp wrote the reply keeps the reply shown; the file's copy takes its place", () => {
    const store = new ChatStore();
    const ids = () => store.getSnapshot().entries.map((entry) => entry.id);
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T + 1 };
    store.setWindow([fileEntry("u1", user)], false);
    store.apply(event({ type: "message_end", messageId: "msg-2", message: assistant([], T + 2) }));
    // The window read at the turn's end: the file has the question but not the reply yet.
    store.setWindow([fileEntry("u1", user)], false, true);
    expect(ids()).toEqual(["u1", `live-msg-2-${T + 2}`]);
    expect(store.beyondWindow).toBe(true);
    // Read again once omp wrote it: the file's copy, once.
    store.setWindow(
      [fileEntry("u1", user), fileEntry("a2", { ...assistant([], T + 2) })],
      false,
      true,
    );
    expect(ids()).toEqual(["u1", "a2"]);
    expect(store.beyondWindow).toBe(false);
  });

  test("a turn's end read since the newest file entry adds only what is new: older rows stay, the live reply becomes the file's", () => {
    const store = new ChatStore();
    const ids = () => store.getSnapshot().entries.map((entry) => entry.id);
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T + 1 };
    store.setWindow([fileEntry("o1", { ...user, timestamp: T }), fileEntry("u1", user)], true);
    store.apply(event({ type: "message_end", messageId: "msg-2", message: assistant([], T + 2) }));
    expect(store.newestFileId).toBe("u1");
    expect(store.extendWindow("u1", [fileEntry("a2", { ...assistant([], T + 2) })])).toBe(true);
    expect(ids()).toEqual(["o1", "u1", "a2"]);
    expect(store.getSnapshot().hasOlder).toBe(true);
    expect(store.newestFileId).toBe("a2");
    // Nothing new: what is shown stays.
    expect(store.extendWindow("a2", [])).toBe(true);
    expect(ids()).toEqual(["o1", "u1", "a2"]);
    // An entry no longer shown cannot be extended from: the caller reads the whole window.
    expect(store.extendWindow("gone", [])).toBe(false);
  });

  test("a new chat whose file omp has not written keeps what came by events; a branch's window drops it", () => {
    const store = new ChatStore();
    const ids = () => store.getSnapshot().entries.map((entry) => entry.id);
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T + 1 };
    store.apply(event({ type: "message_end", messageId: "msg-1", message: user }));
    store.apply(event({ type: "message_end", messageId: "msg-2", message: assistant([], T + 2) }));
    store.setWindow([], false, true);
    expect(ids()).toEqual([`live-msg-1-${T + 1}`, `live-msg-2-${T + 2}`]);
    // An Edit went back to before both: its branch's window is all that shows.
    store.setWindow([fileEntry("u0", { role: "user", content: "a", timestamp: T })], false);
    expect(ids()).toEqual(["u0"]);
  });

  test("a message that starts a turn shows at once and the chat works; omp's copy takes its place (#2828)", () => {
    const store = new ChatStore();
    store.sendStarted("hi", []);
    const shown = store.getSnapshot();
    expect(shown.working).toBe(true);
    expect(shown.entries.map((entry) => (entry as { message?: unknown }).message)).toMatchObject([
      { role: "user", content: "hi" },
    ]);

    // omp starts the turn seconds later and sends the message back: one message, omp's.
    store.sentTaken();
    store.apply(event({ type: "agent_start" }));
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T };
    store.apply(event({ type: "message_end", messageId: "msg-1", message: user }));
    const entries = store.getSnapshot().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ message: user });
  });

  test("a picture sent stays the one that was sent as omp's copy of the message takes its place", () => {
    const picture = (data: string) => ({ type: "image" as const, data, mimeType: "image/png" });
    const copy = (...pictures: string[]) => ({
      role: "user",
      content: [{ type: "text", text: "look" }, ...pictures.map(picture)],
      timestamp: Date.now(),
    });
    const shownAfter = (message: ReturnType<typeof copy>): unknown => {
      const store = new ChatStore();
      store.sendStarted("look", [picture("own 1"), picture("own 2")]);
      store.apply(event({ type: "message_end", messageId: "msg-1", message }));
      const { entries } = store.getSnapshot();
      expect(entries).toHaveLength(1);
      return (entries[0] as unknown as { readonly message: unknown }).message;
    };
    expect(shownAfter(copy("omp's 1", "omp's 2"))).toEqual(copy("own 1", "own 2"));
    // One that omp left out: which is which nobody can say here.
    expect(shownAfter(copy("omp's 1"))).toEqual(copy("omp's 1"));
  });

  test("and it stays as the file is read: with the message, as an older part, and as its first copy", () => {
    const picture = (data: string) => ({ type: "image" as const, data, mimeType: "image/png" });
    const at = Date.now();
    const copy = (...pictures: string[]) => ({
      role: "user",
      content: [{ type: "text", text: "look" }, ...pictures.map(picture)],
      timestamp: at,
    });
    const reply = assistant([{ type: "text", text: "A cat" }], at + 1);
    const asked = fileEntry("e1", copy("omp's 1", "omp's 2"));
    const answered = fileEntry("e2", reply as never);
    const own = copy("own 1", "own 2");
    const told = (...heard: unknown[]): ChatStore => {
      const store = new ChatStore();
      store.sendStarted("look", [picture("own 1"), picture("own 2")], { taken: true });
      for (const message of heard)
        store.apply(event({ type: "message_end", messageId: "msg", message }));
      return store;
    };
    const first = (store: ChatStore) => store.getSnapshot().entries[0];

    const whole = told(copy("omp's 1", "omp's 2"), reply);
    whole.setWindow([asked, answered], false, true);
    expect(first(whole)).toEqual({ ...asked, message: own });
    // Read once more, after the next turn.
    whole.setWindow([asked, answered], false, true);
    expect(first(whole)).toEqual({ ...asked, message: own });

    // The message is larger than the part of the file that is read first.
    const parts = told(copy("omp's 1", "omp's 2"), reply);
    parts.setWindow([answered], true, true);
    expect(first(parts)).toMatchObject({ message: own });
    parts.prependWindow("e2", [asked], false);
    expect(parts.getSnapshot().entries).toEqual([{ ...asked, message: own }, answered]);

    // Its turn was over before the app heard of it.
    const unheard = told();
    unheard.setWindow([asked, answered], false, true);
    expect(unheard.getSnapshot().entries).toEqual([{ ...asked, message: own }, answered]);
  });

  test("a message the server does not have after a second is said to be sending, until it has it", () => {
    const store = new ChatStore();
    const label = () => store.getSnapshot().activity?.label;
    store.sendStarted("hi", []);
    // On a good line the server has it before anything is said.
    expect(label()).toBe("Working");
    vi.advanceTimersByTime(1_000);
    expect(label()).toBe("Sending");
    // The link is back and omp's state read before the message got there says that nothing runs.
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never,
      store.activityMark,
    );
    expect(label()).toBe("Sending");
    store.sentTaken();
    expect(label()).toBe("Working");
  });

  test("a message whose turn was over before this page followed the chat stands once: the file's copy takes its place", () => {
    const said = (id: string, text: string, timestamp: number) =>
      fileEntry(id, { role: "user", content: [{ type: "text", text }], timestamp });
    const shown = (store: ChatStore) => store.getSnapshot().entries.map((entry) => entry.id);
    const before = [
      said("u1", "go on", T),
      fileEntry("a1", { ...assistant([]), timestamp: T + 1 }),
    ];

    const store = new ChatStore();
    let found = 0;
    store.onSentFound = () => (found += 1);
    store.setWindow(before, false);
    // The same words as an earlier message: only what comes after what was shown at Send can be this one.
    store.sendStarted("go on", []);
    store.setWindow(before, false, true);
    expect(shown(store)).toHaveLength(3);
    expect(found).toBe(0);
    store.extendWindow("a1", [said("u2", "go on", T + 2)]);
    expect(shown(store)).toEqual(["u1", "a1", "u2"]);
    // Whether its reply still runs is for the server to say: nothing came by events.
    expect(found).toBe(1);

    // Sent before anything was shown: its time tells it from the same words said long before.
    const early = new ChatStore();
    early.sendStarted("go on", [], { at: T + 60 * 60_000 });
    early.setWindow(before, false, true);
    expect(shown(early)).toHaveLength(3);
    early.setWindow([...before, said("u2", "go on", T + 60 * 60_000 - 5_000)], false, true);
    expect(shown(early)).toEqual(["u1", "a1", "u2"]);
  });

  test("a message into a running reply shows in the queue from Send on, once, also when the answer comes first", () => {
    const store = new ChatStore();
    const going = () => store.getSnapshot().going.map(({ text }) => text);
    const queued = (steering: readonly string[]) =>
      store.apply(event({ type: "queue_update", steering, followUp: [], liveSteered: 0 }));
    store.addGoing({ sendId: "s1", text: "also this", images: [], queue: "steering" });
    store.addGoing({ sendId: "s2", text: "and that", images: [], queue: "steering" });
    expect(going()).toEqual(["also this", "and that"]);
    // Answered, it stays until omp's own list has it.
    store.goingAnswered("s1");
    expect(going()).toEqual(["also this", "and that"]);
    queued(["also this"]);
    expect(going()).toEqual(["and that"]);
    expect(store.getSnapshot().queue.steering).toEqual(["also this"]);
    // On a line that stands still it stays: omp's word of it is on its way.
    store.goingAnswered("s2");
    vi.advanceTimersByTime(5_000);
    expect(going()).toEqual(["and that"]);
    // omp took it into the reply without queueing it.
    store.apply(event({ type: "message_start", messageId: "a1", message: assistant([]) }));
    vi.advanceTimersByTime(5_000);
    expect(going()).toEqual([]);
    // One that did not go leaves at once: its words are the box's again.
    store.addGoing({ sendId: "s3", text: "not this", images: [], queue: "followUp" });
    store.goingAnswered("s3", true);
    expect(going()).toEqual([]);
  });

  test("the same words sent again before the turn's end was read back stay shown until omp has them", () => {
    const store = new ChatStore();
    const said = (id: string, content: string, timestamp: number) =>
      fileEntry(id, { role: "user", content, timestamp });
    const users = () =>
      store
        .getSnapshot()
        .entries.filter((entry) => entry.type === "message" && entry.message.role === "user")
        .length;
    store.setWindow([said("u1", "hello", T - 9)], false, true);
    store.sendStarted("continue", []);
    store.apply(event({ type: "agent_start" }));
    const first = { role: "user", content: "continue", timestamp: T };
    store.apply(event({ type: "message_end", messageId: "m1", message: first }));
    store.apply(event({ type: "agent_end", messages: [] }));
    store.sendStarted("continue", []);
    expect(users()).toBe(3);
    // The first one's turn is read back from the file: it is no copy of the second.
    store.extendWindow("u1", [said("u2", "continue", T)]);
    expect(users()).toBe(3);
    store.extendWindow("u2", [said("u3", "continue", T + 60_000)]);
    expect(users()).toBe(3);
  });

  test("a run that omp goes on with by itself is at work between its turns too, until its last one ends", () => {
    const store = new ChatStore();
    const starts = () => store.apply(event({ type: "agent_start" }));
    const ends = (how: object) => store.apply(event({ type: "agent_end", messages: [], ...how }));
    const working = () => buildRows(store.getSnapshot()).some(({ kind }) => kind === "working");
    starts();
    ends({ isTerminal: false, yielded: false });
    expect([working(), store.getSnapshot().working]).toEqual([true, true]);
    starts();
    ends({ isTerminal: true, yielded: true });
    expect([working(), store.getSnapshot().working]).toEqual([false, false]);
    // One that only work in the background takes up again rests until then.
    starts();
    ends({ isTerminal: false, awaitingAsyncWork: true });
    expect(working()).toBe(false);
    // And so does one that gave up trying again.
    starts();
    ends({ isTerminal: false });
    store.apply(event({ type: "auto_retry_end", success: false, attempt: 3 }));
    expect(working()).toBe(false);
  });

  test("two messages with the same words into a running reply: each stays on its way until omp has it", () => {
    const store = new ChatStore();
    const going = () => store.getSnapshot().going.map(({ sendId }) => sendId);
    const queued = (steering: readonly string[]) =>
      store.apply(event({ type: "queue_update", steering, followUp: [], liveSteered: 0 }));
    store.addGoing({ sendId: "s1", text: "ok", images: [], queue: "steering" });
    store.addGoing({ sendId: "s2", text: "ok", images: [], queue: "steering" });
    queued(["ok"]);
    expect(going()).toEqual(["s2"]);
    queued(["ok"]);
    expect(going()).toEqual(["s2"]);
    queued(["ok", "ok"]);
    expect(going()).toEqual([]);
  });

  test("a message that did not go is given to the box with why, and to nobody while no box is there", () => {
    const store = new ChatStore();
    expect(store.giveBack({ text: "hi", images: [] }, "no")).toBe(false);
    const back: unknown[] = [];
    store.onSendDropped((sent) => back.push(sent));
    expect(store.giveBack({ text: "hi", images: [] }, "the chat is gone")).toBe(true);
    expect(back).toEqual([{ text: "hi", images: [] }]);
    expect(store.getSnapshot().notices.map(({ text }) => text)).toEqual([
      "Could not send the message. The chat is gone.",
    ]);
  });

  test("a message whose prompt never reached the model leaves the chat, and the chat stops working (#2828)", () => {
    const store = new ChatStore();
    store.sendStarted("hi", [], { taken: true });
    store.apply(
      event({
        type: "prompt_result",
        requestId: "r1",
        agentInvoked: false,
        status: "completed",
        sessionSettled: true,
      }),
    );
    expect(store.getSnapshot().entries).toEqual([]);
    expect(store.getSnapshot().working).toBe(false);
  });

  test.each([
    ["Out of reach.", ["error: Could not send the message. Out of reach."]],
    // The chat said so as it opened: once is enough.
    [noModelWords("Sign-in"), [`warning: ${noModelWords("Sign-in")}`]],
  ])(
    "a message whose setup failed says why and goes back to the box, neither lost nor shown as sent: %s",
    (why, said) => {
      const store = new ChatStore();
      if (noModelOf(why) !== null)
        store.apply(event({ type: "ui_notify", message: why, notifyType: "warning" }));
      const back: unknown[] = [];
      store.onSendDropped((sent) => back.push(sent));
      store.sendStarted("hi", [], { taken: true });
      store.apply(
        event({
          type: "prompt_result",
          requestId: "r1",
          agentInvoked: false,
          status: "error",
          error: { message: why, retryable: false },
          sessionSettled: true,
        }),
      );
      expect(store.getSnapshot().entries).toEqual([]);
      expect(store.getSnapshot().working).toBe(false);
      expect(back).toEqual([{ text: "hi", images: [] }]);
      expect(store.getSnapshot().notices.map(({ text, level }) => `${level}: ${text}`)).toEqual(
        said,
      );
    },
  );

  test("Stop before omp started the turn: the chat stops working and the message goes back to the box (#2828)", () => {
    const store = new ChatStore();
    const back: unknown[] = [];
    store.onSendDropped((sent) => back.push(sent));
    const image = { type: "image", data: "aGk=", mimeType: "image/png" } as const;
    store.sendStarted("hi", [image], { taken: true });
    // omp dropped the message: no run, and a result that says the prompt was aborted.
    store.apply(
      event({
        type: "prompt_result",
        requestId: "r1",
        agentInvoked: true,
        status: "aborted",
        sessionSettled: true,
      }),
    );
    expect(store.getSnapshot().entries).toEqual([]);
    expect(store.getSnapshot().working).toBe(false);
    expect(back).toEqual([{ text: "hi", images: [image] }]);
  });

  test("Retry's turn is its own, also when it begins before the server's answer: the chat rests at its end", () => {
    for (const status of ["completed", "error", "aborted"]) {
      const store = new ChatStore();
      const back: unknown[] = [];
      store.onSendDropped((sent) => back.push(sent));
      store.sendStarted("/retry", []);
      store.apply(event({ type: "agent_start" }));
      store.sentTaken();
      const content = [{ type: "text", text: "Now." }];
      const message = { role: "assistant", content, stopReason: status, timestamp: T };
      store.apply(event({ type: "message_end", messageId: "msg-1", message }));
      store.apply(event({ type: "agent_end", messages: [], isTerminal: true }));
      const error = { message: "No.", retryable: false };
      store.apply(
        event({ type: "prompt_result", requestId: "r1", agentInvoked: true, status, error }),
      );
      expect(store.getSnapshot().entries).toHaveLength(1);
      expect(store.getSnapshot().working).toBe(false);
      expect(store.getSnapshot().notices).toEqual([]);
      expect(back).toEqual([]);
    }
  });

  test("Stop during the turn leaves the message in the chat, not in the box", () => {
    const store = new ChatStore();
    const back: unknown[] = [];
    store.onSendDropped((sent) => back.push(sent));
    store.sendStarted("hi", []);
    store.sentTaken();
    const user = { role: "user", content: [{ type: "text", text: "hi" }], timestamp: T };
    store.apply(event({ type: "agent_start" }));
    store.apply(event({ type: "message_end", messageId: "msg-1", message: user }));
    store.apply(event({ type: "agent_end", messages: [] }));
    store.apply(
      event({
        type: "prompt_result",
        requestId: "r1",
        agentInvoked: true,
        status: "aborted",
        sessionSettled: true,
      }),
    );
    expect(store.getSnapshot().entries).toHaveLength(1);
    expect(store.getSnapshot().working).toBe(false);
    expect(back).toEqual([]);
  });

  test("a running tool shows until its end, and every tool stops showing when omp's turn ends", () => {
    const store = new ChatStore();
    store.apply(event({ type: "agent_start" }));
    store.apply(
      event({ type: "tool_execution_start", toolCallId: "a", toolName: "bash", args: {} }),
    );
    store.apply(
      event({ type: "tool_execution_start", toolCallId: "b", toolName: "read", args: {} }),
    );
    store.apply(
      event({
        type: "tool_execution_end",
        toolCallId: "a",
        toolName: "bash",
        result: {},
        isError: false,
      }),
    );
    expect([...store.getSnapshot().activeTools.keys()]).toEqual(["b"]);
    expect(store.getSnapshot().working).toBe(true);
    store.apply(event({ type: "agent_end", messages: [] }));
    expect(store.getSnapshot().activeTools.size).toBe(0);
    expect(store.getSnapshot().working).toBe(false);
  });

  test("a retried tool batch drops its stopped result and the stop after it, so the call shows as running again", () => {
    const store = new ChatStore();
    const earlier = {
      role: "toolResult",
      toolCallId: "c0",
      toolName: "read",
      content: [{ type: "text", text: "ok" }],
      isError: false,
      timestamp: T - 2,
    };
    const user = { role: "user", content: [{ type: "text", text: "go" }], timestamp: T - 1 };
    const calls = {
      ...assistant([
        { type: "toolCall", id: "c1", name: "bash", arguments: { command: "sleep 30" } },
      ]),
      stopReason: "toolUse",
    };
    const stopped = {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [{ type: "text", text: "aborted" }],
      isError: true,
      timestamp: T + 1,
    };
    const stop = {
      ...assistant([], T + 2),
      stopReason: "aborted",
      errorMessage: "Interrupted by user",
    };
    store.setWindow(
      [
        fileEntry("r0", earlier),
        fileEntry("u1", user),
        fileEntry("a1", calls),
        fileEntry("r1", stopped),
        fileEntry("x1", stop),
      ],
      false,
    );
    const ids = () => store.getSnapshot().entries.map((entry) => entry.id);

    store.apply(event({ type: "agent_start" }));
    expect(ids()).toEqual(["r0", "u1", "a1", "r1", "x1"]);

    store.apply(event({ type: "agent_start", resumedToolCallIds: ["c1"] }));
    expect(ids()).toEqual(["r0", "u1", "a1"]);
    store.apply(
      event({
        type: "message_end",
        messageId: "r2",
        message: {
          ...stopped,
          content: [{ type: "text", text: "done" }],
          isError: false,
          timestamp: T + 9,
        },
      }),
    );
    expect(toolResults(store.getSnapshot().entries).get("c1")?.isError).toBe(false);
  });

  test("two calls that end in the same millisecond each show their result, and once when the file is read back", () => {
    const store = new ChatStore();
    const result = (toolCallId: string) => ({
      role: "toolResult",
      toolCallId,
      toolName: "read",
      content: [{ type: "text", text: toolCallId }],
      isError: false,
      timestamp: T + 1,
    });
    for (const id of ["c1", "c2"])
      store.apply(event({ type: "message_end", messageId: id, message: result(id) }));
    expect([...toolResults(store.getSnapshot().entries).keys()]).toEqual(["c1", "c2"]);
    // The file has the first of them only yet.
    store.setWindow([fileEntry("r1", result("c1"))], false, true);
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual([
      "r1",
      expect.stringMatching(/^live-c2/),
    ]);
  });

  test("a command left running in the background reports on its call's card, never as a call still running (#2800)", () => {
    const store = new ChatStore();
    const calls = {
      ...assistant([
        {
          type: "toolCall",
          id: "c1",
          name: "bash",
          arguments: { command: "sleep 600", async: true },
        },
      ]),
      stopReason: "toolUse",
    };
    const backgrounded = {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [{ type: "text", text: "Backgrounded as job bg_1" }],
      isError: false,
      timestamp: T + 1,
    };
    store.setWindow([fileEntry("a1", calls), fileEntry("r1", backgrounded)], false);
    store.apply(event({ type: "agent_start" }));
    const frame = (state: string, text: string) => ({
      content: [{ type: "text", text }],
      details: { async: { state, jobId: "bg_1", type: "bash" } },
    });
    // The job goes on long after its call returned: each report is the card's, not a running call's.
    for (const [state, text] of [
      ["running", "half way"],
      ["completed", "all done"],
    ] as const) {
      store.apply(
        event({
          type: "tool_execution_update",
          toolCallId: "c1",
          toolName: "bash",
          args: {},
          partialResult: frame(state, text),
        }),
      );
      // Updates publish once a frame.
      vi.advanceTimersToNextFrame();
      const snapshot = store.getSnapshot();
      expect(snapshot.activeTools.size).toBe(0);
      expect(toolResults(snapshot.entries, snapshot.jobs).get("c1")).toMatchObject({
        content: [{ type: "text", text }],
        details: { async: { state } },
      });
    }
    // Long after, the call's message has left the chat's window of entries (a long chat): nothing shows as a call still
    // running at the chat's end, where a report used to bring the call back as one.
    expect(
      buildRows({ ...store.getSnapshot(), entries: [] }).some((row) => row.kind === "tools"),
    ).toBe(false);
  });

  test("older entries go in front without repeating the ones already shown", () => {
    const store = new ChatStore();
    store.setWindow([fileEntry("e3", { role: "user", content: "c", timestamp: T + 3 })], true);
    store.prependWindow(
      "e3",
      [
        fileEntry("e1", { role: "user", content: "a", timestamp: T + 1 }),
        fileEntry("e2", { role: "user", content: "b", timestamp: T + 2 }),
        fileEntry("e3", { role: "user", content: "c", timestamp: T + 3 }),
      ],
      false,
    );
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual(["e1", "e2", "e3"]);
    expect(store.getSnapshot().hasOlder).toBe(false);
  });

  test("an older part kept with entries twice shows each once", () => {
    const store = new ChatStore();
    const said = (id: string, at: number) =>
      fileEntry(id, { role: "user", content: id, timestamp: T + at });
    store.setWindow([said("e4", 4)], true);
    store.prependWindow(
      "e4",
      [said("e1", 1), said("e2", 2), said("e3", 3), said("e2", 2), said("e3", 3)],
      false,
    );
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual(["e1", "e2", "e3", "e4"]);
  });

  test("the read of an older window shows while under way and ends with its entries in front", () => {
    const store = new ChatStore();
    store.setWindow([fileEntry("e3", { role: "user", content: "c", timestamp: T + 3 })], true);
    store.setOlderLoad("loading");
    expect(store.getSnapshot().olderLoad).toBe("loading");
    store.prependWindow(
      "e3",
      [fileEntry("e2", { role: "user", content: "b", timestamp: T + 2 })],
      true,
    );
    // The transcript's top says Loading earlier messages no more, and reads the next window when the reader is near.
    expect(store.getSnapshot().olderLoad).toBe("idle");
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual(["e2", "e3"]);
  });

  test("an older part whose place is gone is left out, and the older messages may be read again", () => {
    const store = new ChatStore();
    const said = (n: number) =>
      fileEntry(`e${n}`, { role: "user", content: `m${n}`, timestamp: T + n });
    store.setWindow([said(50), said(51)], true);
    store.setOlderLoad("loading");
    store.setWindow([said(400), said(401)], true);
    expect(store.prependWindow("e50", [said(48), said(49)], false)).toBe(false);
    const { entries, hasOlder, olderLoad } = store.getSnapshot();
    expect([entries.map(({ id }) => id), hasOlder, olderLoad]).toEqual([
      ["e400", "e401"],
      true,
      "idle",
    ]);
  });

  test("an older window that failed to read may be read again once the chat's window is read again", () => {
    const store = new ChatStore();
    store.setWindow([fileEntry("e3", { role: "user", content: "c", timestamp: T + 3 })], true);
    store.setOlderLoad("failed");
    expect(store.getSnapshot().olderLoad).toBe("failed");
    // The link came back and the chat's newest window was read over it (a resync).
    store.setWindow([fileEntry("e3", { role: "user", content: "c", timestamp: T + 3 })], true);
    expect(store.getSnapshot().olderLoad).toBe("idle");
  });

  test("a new chat's first turn, longer than the window, stays shown until the older windows bring the file's copies", () => {
    const store = new ChatStore();
    const said = (n: number) => ({ role: "user" as const, content: `m${n}`, timestamp: T + n });
    const ids = () => store.getSnapshot().entries.map((entry) => entry.id);
    for (const n of [1, 2, 3, 4])
      store.apply(event({ type: "message_end", messageId: `m${n}`, message: said(n) }));
    const [first, second] = ids();
    // The turn's end reads the file: its last window holds only the newest message.
    store.setWindow([fileEntry("e4", said(4))], true, true);
    expect(ids()).toEqual([first, second, expect.stringMatching(/^live-m3/), "e4"]);
    // The older windows are read from the file's oldest entry shown, not from one that came by an event.
    expect(store.oldestId).toBe("e4");
    expect(store.fileEntries.map((entry) => entry.id)).toEqual(["e4"]);
    store.prependWindow("e4", [fileEntry("e3", said(3))], true);
    expect(ids()).toEqual([first, second, "e3", "e4"]);
    // A turn's end read since the file's newest entry leaves them there too.
    store.extendWindow("e4", [fileEntry("e5", said(5))]);
    expect(ids()).toEqual([first, second, "e3", "e4", "e5"]);
    store.prependWindow("e3", [fileEntry("e1", said(1)), fileEntry("e2", said(2))], false);
    expect(ids()).toEqual(["e1", "e2", "e3", "e4", "e5"]);
  });

  test("messages from before a gap make way for a window that does not reach them", () => {
    const store = new ChatStore();
    const said = (n: number) => ({ role: "user" as const, content: `m${n}`, timestamp: T + n });
    store.apply(event({ type: "message_end", messageId: "m1", message: said(1) }));
    // The link was away for longer than the server keeps events: what came between is only in the file.
    store.setWindow([fileEntry("e50", said(50)), fileEntry("e51", said(51))], true, true);
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual(["e50", "e51"]);
  });

  test("a window read again keeps the older entries shown in front of it, and a branch's keeps its ancestors (#2768)", () => {
    const store = new ChatStore();
    const message = (n: number) =>
      fileEntry(`e${n}`, { role: "user", content: `m${n}`, timestamp: T + n });
    const ids = () => store.getSnapshot().entries.map((entry) => entry.id);
    store.setWindow([message(3), message(4)], true);
    store.prependWindow("e3", [message(1), message(2)], false);
    // A turn ended: the newest window is read again, one entry further on. What the reader loaded above stays.
    store.setWindow([message(4), message(5)], true);
    expect(ids()).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(store.getSnapshot().hasOlder).toBe(false);
    // Edit went back to e3: its branch's window ends there, with e1 and e2 still in front.
    store.setWindow([message(2), message(3)], true);
    expect(ids()).toEqual(["e1", "e2", "e3"]);
    // Another file's window shares no entry: it replaces what was shown.
    store.setWindow([fileEntry("x1", { role: "user", content: "x", timestamp: T + 9 })], true);
    expect(ids()).toEqual(["x1"]);
    expect(store.getSnapshot().hasOlder).toBe(true);
  });

  test("a message replayed from before the file's window is left to the older windows; one after it is added (#2768)", () => {
    const store = new ChatStore();
    store.setWindow([fileEntry("e5", { role: "user", content: "m5", timestamp: T + 5 })], true);
    store.apply(
      event({
        type: "message_end",
        messageId: "old",
        message: { role: "user", content: "m1", timestamp: T + 1 },
      }),
    );
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual(["e5"]);
    expect(store.beyondWindow).toBe(false);
    store.apply(
      event({
        type: "message_end",
        messageId: "new",
        message: { role: "user", content: "m6", timestamp: T + 6 },
      }),
    );
    expect(store.getSnapshot().entries).toHaveLength(2);
    expect(store.beyondWindow).toBe(true);
  });

  test("the queue is omp's again once the file has the message that was leaving it as the line went", () => {
    const store = new ChatStore();
    const said = (text: string, at: number) => ({ role: "user", content: text, timestamp: T + at });
    const waits = (...steering: string[]) =>
      store.apply(event({ type: "queue_update", steering, followUp: [], liveSteered: 0 }));
    store.setWindow([fileEntry("e1", said("first", 1))], false);
    waits("second");
    store.apply(event({ type: "message_start", messageId: "m2", message: { role: "user" } }));
    waits();
    // The line went before the message was told to its end: until the file is read it stands where it stood.
    waits("third");
    expect(store.getSnapshot().queue.steering).toEqual(["second"]);
    const file = [fileEntry("e1", said("first", 1)), fileEntry("e2", said("second", 2))];
    store.setWindow(file, false, true);
    expect(store.getSnapshot().queue.steering).toEqual(["third"]);
  });

  test("steers already sent into the reply stand apart from the messages that can still be taken back", () => {
    const store = new ChatStore();
    const pixel = { type: "image" as const, data: "AAAA", mimeType: "image/png" };
    store.apply(
      event({
        type: "queue_update",
        steering: ["already sent", "check [Image #1, 1x1] too"],
        followUp: ["then write the docs"],
        liveSteered: 1,
        // The chat host's pictures of each queued message, in omp's order: they stay with their message.
        images: { steering: [[], [pixel]], followUp: [[]] },
      } as never),
    );
    expect(store.getSnapshot().queue).toEqual({
      taken: [{ text: "already sent", images: [] }],
      steering: ["check [Image #1, 1x1] too"],
      followUp: ["then write the docs"],
      images: { steering: [[pixel]], followUp: [[]] },
    });
    store.apply(event({ type: "queue_update", steering: [], followUp: [], liveSteered: 0 }));
    expect(store.getSnapshot().queue).toEqual({
      taken: [],
      steering: [],
      followUp: [],
      images: { steering: [], followUp: [] },
    });
  });

  test("the thinking level shows the level chosen, not the one `auto` resolved to", () => {
    const store = new ChatStore();
    store.apply(event({ type: "thinking_level_changed", thinkingLevel: "high" }));
    expect(store.getSnapshot().thinkingLevel).toBe("high");
    store.apply(
      event({ type: "thinking_level_changed", thinkingLevel: "medium", configured: "auto" }),
    );
    expect(store.getSnapshot().thinkingLevel).toBe("auto");
  });

  test("a chat found at work says since when it is, by its messages; one whose turn begins here counts from then", () => {
    vi.setSystemTime(T + 600_000);
    const store = new ChatStore();
    const since = () => (store.getSnapshot().activity?.since ?? 0) - T;
    const at = (id: string, seconds: number, role: string, stopReason?: string) =>
      fileEntry(id, { role, content: [], timestamp: T + seconds * 1_000, stopReason });
    const reads = (entries: SessionEntry[]) => store.setWindow(entries, true, true);
    const foundAtWork = () =>
      store.setState(
        { isStreaming: true, queuedMessages: { steering: [], followUp: [] } } as never,
        store.activityMark,
      );
    foundAtWork();
    // The copy kept of it says nothing: other turns may have come since.
    store.takeUp(null, [at("u0", -9_000, "user"), at("a0", -8_990, "assistant", "toolUse")], true);
    expect(since()).toBe(600_000);

    const turn = [
      at("u1", 60, "user"),
      at("a1", 70, "assistant", "toolUse"),
      at("r1", 80, "toolResult"),
    ];
    reads([at("a0", 10, "assistant", "stop"), at("u0", 20, "user"), ...turn]);
    expect(since()).toBe(60_000);
    // Said into the turn, it begins no other. And of one longer than what is shown: since then at least.
    reads([...turn, at("u2", 90, "user"), at("a2", 95, "assistant", "toolUse")]);
    expect(since()).toBe(60_000);
    reads([at("r1", 80, "toolResult"), at("u2", 90, "user"), at("a2", 95, "assistant", "toolUse")]);
    expect(since()).toBe(60_000);

    store.setPhase("live");
    store.apply(event({ type: "agent_end", messages: [] }));
    vi.setSystemTime(T + 700_000);
    store.apply(event({ type: "agent_start" }));
    reads([...turn, at("a3", 650, "assistant", "stop"), at("u3", 699, "user")]);
    expect(since()).toBe(700_000);
    // The line was gone, and the next turn began meanwhile.
    store.setPhase("reconnecting");
    vi.setSystemTime(T + 900_000);
    foundAtWork();
    reads([at("u3", 699, "user"), at("a4", 750, "assistant", "stop"), at("u4", 800, "user")]);
    expect(since()).toBe(800_000);
  });

  test("a reply tried again after an error is the same turn: its clock goes on, here and on a page opened meanwhile", () => {
    vi.setSystemTime(T);
    const store = new ChatStore();
    const said = (at: ChatStore) => {
      const { since, label } = at.getSnapshot().activity ?? {};
      return [(since ?? 0) - T, label];
    };
    const failed = {
      ...assistant([{ type: "text", text: "half" }], T + 1_000),
      stopReason: "error",
    };
    const asked = { role: "user", content: "go", timestamp: T };
    const tells = (...events: Record<string, unknown>[]) => {
      for (const each of events) store.apply(event(each));
    };
    tells(
      { type: "agent_start" },
      { type: "message_end", messageId: "u1", message: asked },
      { type: "message_end", messageId: "a1", message: failed },
      {
        type: "auto_retry_start",
        attempt: 1,
        maxAttempts: 3,
        delayMs: 60_000,
        errorMessage: "503",
      },
    );
    expect(said(store)).toEqual([0, "Retrying, attempt 1 of 3"]);
    vi.setSystemTime(T + 60_000);
    tells({ type: "agent_end", messages: [], isTerminal: false }, { type: "agent_start" });
    expect(said(store)).toEqual([0, "Working"]);

    const anew = new ChatStore();
    const state = { isStreaming: true, queuedMessages: { steering: [], followUp: [] } };
    anew.setState(state as never, anew.activityMark);
    const before = fileEntry("a0", { ...assistant([], T - 9_000) });
    anew.setWindow([before, fileEntry("u1", asked), fileEntry("a1", failed)], false, true);
    expect(said(anew)).toEqual([0, "Working"]);
    // The server may tell it of the try alone.
    anew.apply(event({ type: "auto_retry_start", attempt: 1, maxAttempts: 3 }), true);
    anew.apply(event({ type: "agent_start" }), true);
    expect(said(anew)).toEqual([0, "Working"]);
    // With a message after the error, its turn was over.
    const next = { role: "user", content: "again", timestamp: T + 30_000 };
    anew.setWindow(
      [fileEntry("u1", asked), fileEntry("a1", failed), fileEntry("u2", next)],
      false,
      true,
    );
    expect(said(anew)).toEqual([30_000, "Working"]);
  });

  test.for([
    ["error", 9],
    ["aborted", 9],
    ["error", 4 * 60],
    ["aborted", 4 * 60],
  ] as const)(
    "Retry of a reply that ended with %s, %d minutes later: every page counts from the same moment",
    ([stopReason, minutes]) => {
      const END = T + 30 * 60_000;
      const again = END + minutes * 60_000;
      const asked = { role: "user", content: "go", timestamp: T };
      // It worked for long before it failed.
      const failed = { ...assistant([], T + 1_000), stopReason };
      const file = [
        fileEntry("u1", asked),
        { ...fileEntry("a1", failed), timestamp: new Date(END).toISOString() },
      ];
      const since = (at: ChatStore) => ((at.getSnapshot().activity?.since ?? 0) - T) / 60_000;
      const opened = () => {
        const store = new ChatStore();
        store.setWindow(file, false, true);
        store.setPhase("live");
        return store;
      };
      vi.setSystemTime(again);
      const [other, here] = [opened(), opened()];
      here.sendStarted("/retry", []);
      for (const page of [other, here]) page.apply(event({ type: "agent_start" }));
      // Opened as the new reply is written.
      vi.setSystemTime(again + 60_000);
      const anew = new ChatStore();
      const state = { isStreaming: true, queuedMessages: { steering: [], followUp: [] } };
      anew.setState(state as never, anew.activityMark);
      anew.setWindow(file, false, true);
      const message = assistant([{ type: "text", text: "now" }], again);
      for (const page of [other, here, anew])
        page.apply(event({ type: "message_start", messageId: "a2", message }), page === anew);
      anew.setPhase("live");
      const began = minutes < 10 ? 0 : 30 + minutes;
      expect([other, here, anew].map(since)).toEqual([began, began, began]);
    },
  );

  test("a chat opened while it is summed up counts from there, not from the stopped turn that is told again", () => {
    vi.setSystemTime(T + 60_000);
    const store = new ChatStore();
    const queuedMessages = { steering: [], followUp: [] };
    const state = { isStreaming: false, isCompacting: true, queuedMessages };
    store.setState(state as never, store.activityMark);
    const stopped = { ...assistant([], T + 1_000), stopReason: "aborted" };
    const file = [
      fileEntry("u1", { role: "user", content: "go", timestamp: T }),
      fileEntry("a1", stopped),
    ];
    store.setWindow(file, false, true);
    for (const type of ["agent_start", "agent_end", "auto_compaction_start"])
      store.apply(event({ type, isTerminal: true }), true);
    store.setPhase("live");
    const { activity } = store.getSnapshot();
    expect(activity).toEqual({ label: "Compacting the chat", since: T + 60_000 });
  });

  test("a turn that omp begins by itself after a refusal counts from there, not from the message before", () => {
    vi.setSystemTime(T);
    const store = new ChatStore();
    const tells = (...events: Record<string, unknown>[]) => {
      for (const each of events) store.apply(event(each));
    };
    store.setWindow([], false, true);
    store.setPhase("live");
    const asked = { role: "user", content: "go", timestamp: T };
    tells({ type: "agent_start" }, { type: "message_end", messageId: "u1", message: asked });
    const failed = { ...assistant([], T + 1_000), stopReason: "error" };
    tells(
      { type: "message_end", messageId: "a1", message: failed },
      { type: "agent_end", messages: [] },
    );
    vi.setSystemTime(T + 60_000);
    const job = { role: "custom", customType: "async-result", content: "done", display: true };
    tells(
      { type: "agent_start" },
      { type: "message_end", messageId: "c1", message: { ...job, timestamp: T + 60_000 } },
    );
    expect((store.getSnapshot().activity?.since ?? 0) - T).toBe(60_000);
  });

  test("a reply cut off in its thoughts goes as omp, started anew, begins a turn by itself", () => {
    const store = new ChatStore();
    const asked = fileEntry("u1", { role: "user", content: "go", timestamp: T });
    store.setWindow([asked], false, true);
    store.setPhase("live");
    const thinks = assistant([{ type: "thinking", thinking: "so" }], T + 1_000);
    store.apply(event({ type: "agent_start" }));
    store.apply(event({ type: "message_start", messageId: "a1", message: thinks }));
    // The server and omp ended; the new omp works on what a job left.
    store.setPhase("connecting");
    store.setPhase("live");
    store.apply(event({ type: "agent_start" }), true);
    const job = {
      type: "custom_message",
      id: "c1",
      parentId: "u1",
      timestamp: new Date(T + 60_000).toISOString(),
      customType: "async-result",
      content: "done",
      display: true,
    } as unknown as SessionEntry;
    expect(store.getSnapshot().activity?.label).toBe("Thinking");
    store.setWindow([asked, job], false, true);
    expect(store.getSnapshot().stream).toBeNull();
    expect(store.getSnapshot().activity?.label).toBe("Working");
  });

  test("a message that goes from the queue into the chat stands in one of them all the while, and never in both", () => {
    const store = new ChatStore();
    const queue = (steering: string[], liveSteered = 0) =>
      store.apply(event({ type: "queue_update", steering, followUp: [], liveSteered }));
    const places = () => {
      const { entries, queue: waits } = store.getSnapshot();
      return [entries.length, waits.taken.length + waits.steering.length];
    };
    store.apply(event({ type: "agent_start" }));
    queue(["first", "second"], 1);
    const said = (text: string, left: string[], at: number) => {
      store.apply(event({ type: "message_start", messageId: text, message: { role: "user" } }));
      // omp says that the queue is without it before it says the message: the line may drop between the two.
      queue(left);
      const between = places();
      const message = { role: "user", content: text, timestamp: at };
      store.apply(event({ type: "message_end", messageId: text, message }));
      return [between, places()];
    };
    expect(said("first", ["second"], T)).toEqual([
      [0, 2],
      [1, 1],
    ]);
    expect(said("second", [], T + 1)).toEqual([
      [1, 1],
      [2, 0],
    ]);
    // What the state read says of the queue holds, whatever was on its way.
    queue(["third"]);
    store.apply(event({ type: "message_start", messageId: "third", message: { role: "user" } }));
    queue([]);
    const none = { queuedMessages: { steering: [], followUp: [] }, isStreaming: false };
    store.setState(none as never, store.activityMark);
    expect(places()).toEqual([2, 0]);
  });

  test("a command on its way is not taken for the message that waited in omp's queue before it", () => {
    const store = new ChatStore();
    const waits = (steering: string[]) =>
      store.apply(event({ type: "queue_update", steering, followUp: [], liveSteered: 0 }));
    const going = () => store.getSnapshot().going.map(({ text }) => text);
    store.setPhase("live");
    store.apply(event({ type: "agent_start" }));
    waits(["go on"]);
    store.addGoing({ sendId: "s1", text: "/say it", images: [], queue: "steering" });
    store.apply(event({ type: "message_start", messageId: "u1", message: { role: "user" } }));
    waits([]);
    const message = { role: "user", content: "go on", timestamp: T };
    store.apply(event({ type: "message_end", messageId: "u1", message }));
    expect(going()).toEqual(["/say it"]);
    // It begins a turn of its own, and the chat says so before omp does.
    store.apply(event({ type: "agent_end", isTerminal: true }));
    store.goingBegins("s1");
    const { entries, working } = store.getSnapshot();
    expect([going(), entries.length, working]).toEqual([[], 2, true]);
  });

  test.each([
    ["a program's notice", withAppNotice("tests", "All green"), 0, false],
    ["one said long before", "hello", 600_000, false],
    ["one told again as the chat opens", "hello", 0, true],
  ])("a command on its way is not taken for %s", (_what, content, ago, isAgain) => {
    vi.setSystemTime(T);
    const store = new ChatStore();
    store.addGoing({ sendId: "s1", text: "/say it", images: [], queue: "steering" });
    store.goingAnswered("s1");
    const message = { role: "user", content, timestamp: T - ago };
    store.apply(event({ type: "message_end", messageId: "u1", message }), isAgain);
    store.setPhase("live");
    const isGoing = () => store.getSnapshot().going.length > 0;
    expect(isGoing()).toBe(true);
    const own = { role: "user", content: "Say it now.", timestamp: T + 1 };
    store.apply(event({ type: "message_end", messageId: "u2", message: own }));
    expect(isGoing()).toBe(false);
  });

  test("a message that waited as the server and omp ended stands in the chat alone once the new omp begins with it", () => {
    const store = new ChatStore();
    store.setWindow([], false, true);
    store.setPhase("live");
    const queue = { steering: ["next", "later"], followUp: [], liveSteered: 0 };
    store.apply(event({ type: "queue_update", ...queue }));
    store.setPhase("reconnecting");
    store.setPhase("live");
    store.apply(event({ type: "agent_start" }));
    const message = { role: "user", content: "next", timestamp: T };
    store.apply(event({ type: "message_end", messageId: "u1", message }));
    expect(store.getSnapshot().entries).toHaveLength(1);
    expect(store.getSnapshot().queue.steering).toEqual(["later"]);
  });

  test("a turn that began while the line was down is as old as its message, not as the line that is back", () => {
    vi.setSystemTime(T);
    const store = new ChatStore();
    store.setWindow([], false, true);
    store.setPhase("live");
    const begins = (at: number) => {
      const message = { role: "user", content: "go", timestamp: at };
      store.apply(event({ type: "agent_start" }));
      store.apply(event({ type: "message_end", messageId: `u${at}`, message }));
      return (store.getSnapshot().activity?.since ?? 0) - T;
    };
    store.setLine(false);
    vi.setSystemTime(T + 90_000);
    expect(begins(T + 5_000)).toBe(5_000);
    store.apply(event({ type: "agent_end", messages: [] }));
    // Heard as it begins, this device's own clock says it: the two may differ.
    store.setLine(true);
    expect(begins(T + 80_000)).toBe(90_000);
  });

  test("a message sent before the page knew that the chat works does not set back the clock of the turn that runs", () => {
    vi.setSystemTime(T);
    const store = new ChatStore();
    const since = () => (store.getSnapshot().activity?.since ?? 0) - T;
    store.setWindow([fileEntry("e1", { role: "user", content: "go", timestamp: T })], false, true);
    store.setPhase("live");
    // The line is back three minutes into another device's turn, and the message is quicker than the chat's state.
    vi.setSystemTime(T + 180_000);
    store.sendStarted("and this", []);
    expect(since()).toBe(180_000);
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
      store.activityMark,
    );
    // The server refused it as the chat is busy: it goes into the queue.
    store.takeBackSent();
    store.markWorking();
    expect(since()).toBe(0);
    store.dispose();
  });

  test("a queued message the chat has by the time a Stop arrives stands there alone, though the queue stays for the Stop", () => {
    const store = new ChatStore();
    const queue = (steering: string[], followUp: string[]) =>
      store.apply(event({ type: "queue_update", steering, followUp, liveSteered: 0 }));
    store.apply(event({ type: "agent_start" }));
    queue(["first"], ["later"]);
    store.letQueueStay(true);
    // The Stop takes them both out, as the reply had taken the first.
    store.apply(event({ type: "message_start", messageId: "u1", message: { role: "user" } }));
    queue([], []);
    const message = { role: "user", content: "first", timestamp: T };
    store.apply(event({ type: "message_end", messageId: "u1", message }));
    const { entries, queue: shown } = store.getSnapshot();
    expect([entries.length, shown.steering, shown.followUp]).toEqual([1, [], ["later"]]);
  });

  test("a message on its way stays through the turn of another, and the end of that turn", () => {
    const store = new ChatStore();
    const back: string[] = [];
    store.onSendDropped(({ text }) => back.push(text));
    const says = () => {
      const { entries, working } = store.getSnapshot();
      return [
        ...entries.map((entry) => (entry as { message?: { content?: unknown } }).message?.content),
        working,
      ];
    };
    const result = (status: string) =>
      store.apply(
        event({
          type: "prompt_result",
          requestId: "r1",
          agentInvoked: true,
          status,
          sessionSettled: true,
        }),
      );
    const turn = (content: string, at: number) => {
      store.apply(event({ type: "agent_start" }));
      const message = { role: "user", content, timestamp: at };
      store.apply(event({ type: "message_end", messageId: `u${at}`, message }));
    };
    vi.setSystemTime(T);
    store.sendStarted("mine", []);
    // Sent on another device, and stopped there before its turn.
    result("aborted");
    turn("another's", T);
    store.apply(event({ type: "agent_end", messages: [] }));
    result("completed");
    expect(says()).toEqual(["another's", "mine", true]);
    expect(store.mayBeOver(T)).toBe(true);
    store.sentTaken();
    turn("mine", T + 1);
    expect(says()).toEqual(["another's", "mine", true]);
    store.apply(event({ type: "agent_end", messages: [] }));
    expect([...says(), ...back]).toEqual(["another's", "mine", false]);

    // Its own result, told before an answer that came late: the turn of the next message shows whose it was.
    store.apply(event({ type: "session_settled" }));
    store.sendStarted("stopped", []);
    result("aborted");
    store.sentTaken();
    turn("the next", T + 2);
    expect([...says(), ...back]).toEqual(["another's", "mine", "the next", true, "stopped"]);
  });

  test("a state asked for before omp said that it rests does not set the chat to work: a Stop ended the turn it prepared", () => {
    for (const rested of [true, false]) {
      const store = new ChatStore();
      store.setPhase("live");
      const asked = store.activityMark;
      const said = { requestId: "r1", agentInvoked: true, status: "aborted" };
      if (rested) store.apply(event({ type: "prompt_result", ...said, sessionSettled: true }));
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
        asked,
      );
      expect(store.getSnapshot().working).toBe(!rested);
    }
  });

  test("a message sent before this page knew that the chat is paused stands in the queue alone", () => {
    const store = new ChatStore();
    const places = () => {
      const { entries, queue, going, held, working } = store.getSnapshot();
      return [entries.length, queue.steering, going.length, held, working];
    };
    const queue = (steering: string[]) =>
      store.apply(event({ type: "queue_update", steering, followUp: [], liveSteered: 0 }));
    store.sendStarted("hi", []);
    queue(["hi"]);
    expect(places()).toEqual([0, ["hi"], 0, [], false]);
    // Another device's turn goes on working.
    store.sendStarted("and this", []);
    store.apply(event({ type: "agent_start" }));
    queue(["hi", "and this"]);
    expect(places()).toEqual([0, ["hi", "and this"], 0, [], true]);

    // The server's answer comes before omp's queue: it waits as held, and is not on its way as well.
    store.addGoing({ sendId: "s1", text: "third", images: [], queue: "steering" });
    store.goingAnswered("s1");
    store.holdMessage("third", "s1");
    expect(places().slice(2, 4)).toEqual([0, ["third"]]);
    // The answer comes after it, once the line is back: the queue has had it, or the chat has it.
    store.addGoing({ sendId: "s2", text: "fourth", images: [], queue: "steering" });
    const message = { role: "user", content: "fourth", timestamp: T };
    store.apply(event({ type: "message_end", messageId: "u1", message }));
    store.holdMessage("fourth", "s2");
    expect(places().slice(2, 4)).toEqual([0, ["third"]]);
    expect(store.takeBackSent()).toBe(false);
  });

  test("a Stop whose end was lost with the line is over once it was answered, though the chat works on something else", () => {
    const store = new ChatStore();
    const works = () =>
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
        store.activityMark,
      );
    store.apply(event({ type: "agent_start" }));
    store.setStopping(true);
    store.letQueueStay(true);
    store.newsLost();
    works();
    expect(store.getSnapshot().stopping).toBe(true);
    store.letQueueStay(false);
    works();
    expect([store.getSnapshot().stopping, store.getSnapshot().working]).toEqual([false, true]);
    store.dispose();
  });

  test("a chat opened again whose queue holds the message shown since Send works on, as the same answer says", () => {
    const store = new ChatStore();
    store.sendStarted("and the tests", [], { taken: true });
    store.setState(
      { queuedMessages: { steering: ["and the tests"], followUp: [] }, isStreaming: true } as never,
      store.activityMark,
    );
    const { entries, queue, working } = store.getSnapshot();
    expect([entries.length, queue.steering, working]).toEqual([0, ["and the tests"], true]);
    store.dispose();
  });

  test("a reply that omp writes no more once the news was lost goes when it had no word yet, and stays with one", () => {
    const shown = ["", "half"].map((text) => {
      const store = new ChatStore();
      const message = {
        role: "assistant",
        content: text === "" ? [] : [{ type: "text", text }],
        timestamp: T,
      };
      store.apply(event({ type: "message_start", messageId: "a1", message }));
      store.newsLost();
      store.worksOn([]);
      const { stream } = store.getSnapshot();
      store.dispose();
      return stream !== null;
    });
    expect(shown).toEqual([false, true]);
  });

  test("a command whose omp ends as it prepares the turn is back in the box, and the chat rests", () => {
    const store = new ChatStore();
    const back: string[] = [];
    store.onSendDropped(({ text }) => back.push(text));
    store.sendStarted("/say it", [], { taken: true });
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
      store.activityMark,
    );
    store.apply({ kind: "process", status: "exited" } as unknown as ChatSessionEvent);
    expect([back, store.getSnapshot().working]).toEqual([["/say it"], false]);
    store.dispose();
  });

  test("a message sent into a reply that was over by then begins its own turn, and comes back when that is stopped", () => {
    const store = new ChatStore();
    const back: string[] = [];
    store.onSendDropped(({ text }) => back.push(text));
    const sends = (sendId: string, text: string) => {
      store.addGoing({ sendId, text, images: [], queue: "steering" });
      store.goingAnswered(sendId);
      store.goingBegins(sendId);
    };
    const says = () => {
      const { entries, going, working } = store.getSnapshot();
      return [entries.length, going.length, working];
    };
    // An open chat hears first what came before.
    sends("s1", "go on");
    expect(says()).toEqual([0, 1, false]);
    store.setPhase("live");
    expect(says()).toEqual([1, 0, true]);
    // The next one goes into that turn; both are stopped before it starts, and one result says so.
    sends("s2", "and this");
    expect(says()).toEqual([1, 1, true]);
    store.apply(
      event({
        type: "prompt_result",
        requestId: "r1",
        agentInvoked: true,
        status: "aborted",
        sessionSettled: true,
      }),
    );
    vi.advanceTimersByTime(2_000);
    expect([...says(), ...back]).toEqual([0, 0, false, "go on", "and this"]);
  });

  test("the server's replay of a queue and of a reply shows nothing that the file showed as over already", () => {
    const store = new ChatStore();
    const said = { role: "user", content: "go", timestamp: T };
    const reply = { ...assistant([{ type: "text", text: "Done." }], T + 1) };
    store.setWindow([fileEntry("u1", said), fileEntry("a1", reply)], false, true);
    const tells = (value: Record<string, unknown>) => store.apply(event(value), true);
    const seen = () => {
      const { queue, stream } = store.getSnapshot();
      return [queue.steering, stream];
    };
    tells({ type: "queue_update", steering: ["go"], followUp: [], liveSteered: 0 });
    expect(seen()).toEqual([[], null]);
    const begun = { ...reply, content: [] };
    tells({ type: "message_start", messageId: "a1", message: begun });
    store.setPhase("live");
    expect(seen()).toEqual([["go"], null]);
  });

  test("the working row names the most specific step: compaction, a retry, a tool's intent, thinking, writing", () => {
    const store = new ChatStore();
    const label = () => store.getSnapshot().activity?.label;
    expect(store.getSnapshot().activity).toBeNull();
    store.apply(event({ type: "agent_start" }));
    expect(label()).toBe("Working");
    const since = store.getSnapshot().activity?.since;

    store.apply(event({ type: "message_start", messageId: "m", message: assistant([]) }));
    store.apply(
      event({
        type: "message_update",
        messageId: "m",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "thinking_start", contentIndex: 0 },
      }),
    );
    vi.runAllTimers();
    expect(label()).toBe("Thinking");

    store.apply(
      event({
        type: "tool_execution_start",
        toolCallId: "c1",
        toolName: "read",
        args: {},
        intent: "Reading the parser",
      }),
    );
    expect(label()).toBe("Reading the parser");
    store.apply(
      event({ type: "tool_execution_start", toolCallId: "c2", toolName: "bash", args: {} }),
    );
    expect(label()).toBe("Running bash");

    store.apply(
      event({
        type: "auto_retry_start",
        attempt: 2,
        maxAttempts: 3,
        delayMs: 50,
        errorMessage: "x",
      }),
    );
    expect(label()).toBe("Retrying, attempt 2 of 3");
    store.apply(
      event({ type: "auto_compaction_start", reason: "threshold", action: "context-full" }),
    );
    expect(label()).toBe("Compacting the chat");
    // One said meanwhile waits for its end, not for the line.
    store.sendStarted("and then", []);
    vi.advanceTimersByTime(5_000);
    expect(label()).toBe("Compacting the chat");
    // The time counts from the start of the turn, whatever the step.
    expect(store.getSnapshot().activity?.since).toBe(since);

    store.apply(
      event({
        type: "auto_compaction_end",
        action: "context-full",
        aborted: false,
        willRetry: false,
      }),
    );
    const next = { role: "user", content: "and then", timestamp: Date.now() };
    store.apply(event({ type: "message_end", messageId: "u2", message: next }));
    store.apply(event({ type: "agent_end", messages: [] }));
    expect(store.getSnapshot().activity).toBeNull();
  });

  test("a summary somebody asked for can be stopped while no reply runs, and is over with its end", () => {
    const store = new ChatStore();
    const shown = () => store.getSnapshot();
    store.setStopping(true);
    expect(shown().stopping).toBe(false);
    store.apply(
      event({ type: "auto_compaction_start", reason: "threshold", action: "context-full" }),
    );
    expect(shown().working).toBe(false);
    store.setStopping(true);
    expect([shown().stopping, shown().activity?.label]).toEqual([true, "Stopping"]);
    store.apply(
      event({
        type: "auto_compaction_end",
        action: "context-full",
        aborted: true,
        willRetry: false,
      }),
    );
    expect([shown().stopping, shown().activity]).toEqual([false, null]);
  });

  test("a message said during a summary leaves it its clock, and has its own once the summary is through", () => {
    const store = new ChatStore();
    const summary = { reason: "threshold", action: "context-full" };
    const row = () => store.getSnapshot().activity;
    store.apply(event({ type: "auto_compaction_start", ...summary }));
    const since = Date.now();
    vi.advanceTimersByTime(40_000);
    store.sendStarted("and then", [], { taken: true });
    expect(row()).toEqual({ label: "Compacting the chat", since });
    vi.advanceTimersByTime(20_000);
    store.apply(
      event({ type: "auto_compaction_end", ...summary, aborted: false, willRetry: false }),
    );
    expect(row()).toEqual({ label: "Working", since: since + 60_000 });
    store.dispose();
  });

  test("a Stop of a summary is over with it, though a message sent meanwhile has its turn next", () => {
    const store = new ChatStore();
    const summary = { reason: "threshold", action: "context-full" };
    store.apply(event({ type: "auto_compaction_start", ...summary }));
    store.sendStarted("and then", [], { taken: true });
    store.setStopping(true);
    store.apply(
      event({ type: "auto_compaction_end", ...summary, aborted: true, willRetry: false }),
    );
    const { stopping, working } = store.getSnapshot();
    expect([stopping, working]).toEqual([false, true]);
    store.dispose();
  });

  describe("a `!` run", () => {
    const run = (startedAt: number) =>
      ({
        kind: "shell",
        method: "bash",
        input: "ls",
        status: "ended",
        startedAt,
        result: { output: "a.ts\n", exitCode: 0, cancelled: false, truncated: false },
      }) as unknown as ChatSessionEvent;
    const filed = (timestamp: number) =>
      fileEntry("b1", {
        role: "bashExecution",
        command: "ls",
        output: "a.ts\n",
        exitCode: 0,
        cancelled: false,
        truncated: false,
        timestamp,
      });
    const said = fileEntry("u1", { role: "user", content: "go", timestamp: T });
    const failed = { ...assistant([], T + 9), stopReason: "error", errorMessage: "503" };

    test("stands in the chat once and throughout, whenever omp files it", () => {
      vi.setSystemTime(T + 5_000);
      const store = new ChatStore();
      const ids = () => store.getSnapshot().entries.map(({ id }) => id);
      store.setWindow([said], false);
      store.apply(run(T + 4_000));
      vi.runAllTimers();
      const [, own] = ids();
      // The reply that was written meanwhile is over: omp files the run with the next message.
      const reply = assistant([{ type: "text", text: "Done." }], T + 9_000);
      const answered = fileEntry("a1", reply as unknown as Record<string, unknown>);
      store.setWindow([said, answered], false, true);
      expect(ids()).toEqual(["u1", "a1", own]);
      store.setWindow([said, answered, filed(T + 4_990)], false, true);
      expect(ids()).toEqual(["u1", "a1", "b1"]);

      // Filed at once, and read before anything else is said.
      const other = new ChatStore();
      other.setWindow([said], false);
      other.apply(run(T + 4_000));
      other.setWindow([said, filed(T + 4_990)], false, true);
      expect(other.getSnapshot().entries.map(({ id }) => id)).toEqual(["u1", "b1"]);
    });

    test("does not set the clock of the turn that it ends in, nor that of a try after an error", () => {
      vi.setSystemTime(T + 60_000);
      const store = new ChatStore();
      store.setWindow([said, filed(T + 30_000)], false, true);
      store.setPhase("live");
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
        store.activityMark,
      );
      expect(store.getSnapshot().activity?.since).toBe(T);
      store.apply(event({ type: "message_end", messageId: "a1", message: failed }));
      store.apply(run(T + 50_000));
      store.apply(event({ type: "agent_end", messages: [], isTerminal: false }));
      store.apply(event({ type: "agent_start" }));
      expect(store.getSnapshot().activity?.since).toBe(T);
    });
  });

  describe("a chat taken back to an earlier message", () => {
    const said = (id: string, timestamp: number) =>
      ({ type: "message", id, message: { role: "user", content: id, timestamp } }) as never;
    const opened = () => {
      const store = new ChatStore();
      store.setPhase("live");
      store.setWindow([said("e1", 1), said("e2", 2), said("e3", 3)], false, true);
      store.leavesBranch();
      const shown = () =>
        store
          .getSnapshot()
          .entries.map((entry) => (entry as { message?: { content?: unknown } }).message?.content);
      return { store, shown };
    };

    test("keeps what is said from there as the file is read up to there", () => {
      const { store, shown } = opened();
      const message = { role: "user", content: "anew", timestamp: 10 };
      store.apply(event({ type: "message_end", message, messageId: "m1" }));
      store.setWindow([said("e1", 1)], false);
      expect(shown()).toEqual(["e1", "anew"]);
    });

    test("is known to stand at rows omp had left as it was asked, and not by what was said since", () => {
      const { store, shown } = opened();
      const asked = store.getSnapshot().entries;
      store.apply(event({ type: "agent_start" }));
      const message = { role: "user", content: "anew", timestamp: 10 };
      store.apply(event({ type: "message_end", message, messageId: "m1" }));
      expect(store.showsPast("e3", asked)).toBe(false);
      expect(store.showsPast("e1", asked)).toBe(true);
      store.leavesBranch(asked);
      store.setWindow([said("e1", 1)], false);
      expect(shown()).toEqual(["e1", "anew"]);
      expect(store.showsPast("e1", asked)).toBe(false);
    });

    test("keeps what the file has from there, when a read up to there is answered later", () => {
      const { store, shown } = opened();
      store.setWindow([said("e1", 1), said("anew", 10)], false, true);
      store.setWindow([said("e1", 1)], false);
      expect(shown()).toEqual(["e1", "anew"]);
    });
  });

  test("what waited as the server was replaced stands there until the file says where it went", () => {
    const store = new ChatStore();
    const queue = (steering: string[]) =>
      ({ queuedMessages: { steering, followUp: [], liveSteered: 0 }, isStreaming: true }) as never;
    const waits = () => {
      const { queue: shown, going } = store.getSnapshot();
      return shown.steering.length + going.length;
    };
    store.setPhase("live");
    store.setState(queue(["and the tests"]), store.activityMark);
    expect(waits()).toBe(1);
    store.newsLost();
    store.setState(queue([]), store.activityMark);
    expect(waits()).toBe(1);
    const message = { role: "user", content: "and the tests", timestamp: Date.now() };
    store.setWindow([{ type: "message", id: "e1", message } as never], false, true);
    expect([waits(), store.getSnapshot().entries.length]).toEqual([0, 1]);
  });

  describe("a message stopped before its turn began", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());
    const stopped = event({
      type: "prompt_result",
      requestId: "r1",
      agentInvoked: true,
      status: "aborted",
      sessionSettled: true,
    });
    const opened = () => {
      const store = new ChatStore();
      const back: string[] = [];
      store.onSendDropped(({ text }) => back.push(text));
      store.setPhase("live");
      const says = () => {
        const { entries, going, working } = store.getSnapshot();
        return [entries.length, going.length, working, ...back];
      };
      return { store, says };
    };

    test("leaves the chat at rest, though omp said that it worked while it prepared the turn", () => {
      const { store, says } = opened();
      store.sendStarted("go on", [], { taken: true });
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
        store.activityMark,
      );
      store.apply(stopped);
      expect(says()).toEqual([0, 0, false, "go on"]);
    });

    test("comes back once when the answer to the Stop holds it too, whichever is told first", () => {
      const answer = [{ text: "go on" }, { text: "and the tests" }];
      const first = opened();
      first.store.sendStarted("go on", [], { taken: true });
      first.store.letQueueStay(true);
      first.store.apply(stopped);
      expect(first.store.givenBack(answer)).toEqual([{ text: "and the tests" }]);
      expect(first.says()).toEqual([0, 0, false, "go on"]);

      const last = opened();
      last.store.sendStarted("go on", [], { taken: true });
      last.store.letQueueStay(true);
      expect(last.store.givenBack(answer)).toEqual(answer);
      last.store.apply(stopped);
      expect(last.says()).toEqual([0, 0, false]);
    });

    test("that the Stop gives back before its own answer came is not shown as begun after it", () => {
      const { store, says } = opened();
      store.addGoing({ sendId: "s1", text: "go on", images: [], queue: "steering" });
      expect(store.givenBack([{ text: "go on" }])).toEqual([{ text: "go on" }]);
      store.goingAnswered("s1");
      store.goingBegins("s1");
      expect(says()).toEqual([0, 0, false]);
    });

    test("goes back to the box though the server ended and the chat goes on with the next one", () => {
      for (const paused of [false, true]) {
        const { store, says } = opened();
        store.sendStarted("go on", [], { taken: true });
        store.setStopping(true);
        store.setState(
          { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
          store.activityMark,
        );
        if (paused) store.apply(event({ type: "pause_changed", pausedAt: 5 }));
        const shown = store.windowAsked();
        const next = { role: "user", content: "and the tests", timestamp: Date.now() };
        if (shown())
          store.setWindow([{ type: "message", id: "e1", message: next } as never], false, true);
        expect(says()).toEqual([1, 0, true, "go on"]);
        expect(store.getSnapshot().stopping).toBe(false);
      }
    });

    test("goes back to the box in a chat paused since", () => {
      const { store, says } = opened();
      store.sendStarted("go on", []);
      store.apply(stopped);
      store.apply(event({ type: "pause_changed", pausedAt: 5 }));
      store.sentTaken();
      store.setState(
        {
          queuedMessages: { steering: [], followUp: [] },
          isStreaming: false,
          pausedAt: 5,
        } as never,
        store.activityMark,
      );
      if (store.windowAsked()()) store.setWindow([], false, true);
      expect(says()).toEqual([0, 0, false, "go on"]);
    });

    test("a command does so when omp ends as it prepares the turn", () => {
      const { store, says } = opened();
      store.sendStarted("/review", [], { taken: true });
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
        store.activityMark,
      );
      store.apply({ kind: "process", status: "exited" } as unknown as ChatSessionEvent);
      expect(says()).toEqual([0, 0, false, "/review"]);
    });

    test("goes back to the box when the next one is sent before the file was read", () => {
      const { store, says } = opened();
      store.sendStarted("go on", [], { taken: true });
      store.setStopping(true);
      store.sendStarted("and the tests", []);
      expect(says()).toEqual([1, 0, true, "go on"]);
    });

    test("a command does so too, as nothing runs it twice", () => {
      const { store, says } = opened();
      store.sendStarted("/review", [], { taken: true });
      vi.setSystemTime(Date.now() + 1_000);
      store.newsLost();
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never,
        store.activityMark,
      );
      if (store.windowAsked()()) store.setWindow([], false, true);
      expect(says()).toEqual([0, 0, false, "/review"]);
    });

    test("goes back to the box though the server ended with the word of it", () => {
      const { store, says } = opened();
      store.sendStarted("go on", [], { taken: true });
      store.setStopping(true);
      store.newsLost();
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never,
        store.activityMark,
      );
      if (store.windowAsked()()) store.setWindow([], false, true);
      expect(says()).toEqual([0, 0, false, "go on"]);
    });

    test("goes back to the box though the server ended before its answer came, too", () => {
      const { store, says } = opened();
      const rests = { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never;
      const at = Date.now();
      store.sendStarted("go on", []);
      store.setStopping(true);
      store.setLine(false);
      store.newsLost();
      // The state is read before the message, sent once more as the same one, is answered: it is read again then.
      store.setState(rests, store.activityMark);
      store.sentTaken();
      expect([...says(), store.mayBeOver(at)]).toEqual([1, 0, true, true]);
      store.setState(rests, store.activityMark);
      if (store.windowAsked()()) store.setWindow([], false, true);
      expect(says()).toEqual([0, 0, false, "go on"]);
    });

    test("goes back to the box when omp, which had it, has nothing under way: a page that is gone was told why", () => {
      const state = (isSettled: boolean) =>
        ({
          queuedMessages: { steering: [], followUp: [] },
          isStreaming: false,
          isSettled,
        }) as never;
      const said = { role: "user", content: "and the tests", timestamp: Date.now() };
      const other = [{ type: "message", id: "e1", message: said } as never];
      for (const [isSettled, window, end] of [
        [true, [], [0, 0, false, "go on"]],
        // omp still prepares its turn.
        [false, [], [1, 0, false]],
        // Another was said since, which may be this one in omp's words.
        [true, other, [2, 0, false]],
      ] as const) {
        const { store, says } = opened();
        store.sendStarted("go on", [], { taken: true });
        store.setState(state(isSettled), store.activityMark);
        if (store.windowAsked()()) store.setWindow(window, false, true);
        expect(says()).toEqual(end);
      }
      // Asked before the server had it, the state says nothing of it.
      const { store, says } = opened();
      store.sendStarted("go on", []);
      const asked = store.activityMark;
      store.sentTaken();
      store.setState(state(true), asked);
      if (store.windowAsked()()) store.setWindow([], false, true);
      expect(says()).toEqual([1, 0, false]);
    });

    test('does not have the next turn say "Stopping", though its own end was lost with the server', () => {
      const { store } = opened();
      const works = { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never;
      store.sendStarted("go on", [], { taken: true });
      store.apply(event({ type: "agent_start" }));
      store.setStopping(true);
      store.letQueueStay(true);
      store.setLine(false);
      store.newsLost();
      // The state is read before the Stop, asked for once more, is answered.
      store.setState(works, store.activityMark);
      expect(store.getSnapshot().stopping).toBe(true);
      store.letQueueStay(false);
      expect([store.getSnapshot().stopping, store.getSnapshot().working]).toEqual([false, true]);
    });

    test("leaves every other page at rest too, which knows of nothing but that omp worked", () => {
      const { store, says } = opened();
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
        store.activityMark,
      );
      store.apply(stopped);
      expect(says()).toEqual([0, 0, false]);
    });

    test("goes back to the box also when that is told ahead of the answer that the line had lost", () => {
      const { store, says } = opened();
      store.sendStarted("go on", []);
      store.setLine(false);
      store.apply(stopped);
      expect(says()).toEqual([1, 0, true]);
      store.sentTaken();
      expect(says()).toEqual([0, 0, false, "go on"]);

      const other = opened();
      other.store.addGoing({ sendId: "s1", text: "and this", images: [], queue: "steering" });
      other.store.setLine(false);
      other.store.apply(stopped);
      other.store.goingAnswered("s1");
      other.store.goingBegins("s1");
      expect(other.says()).toEqual([0, 0, false, "and this"]);
    });

    test("is not one sent while the line was down, of which the server had not heard as it told of another", () => {
      const { store, says } = opened();
      store.setLine(false);
      vi.setSystemTime(Date.now() + 1_000);
      const at = Date.now();
      store.addGoing({ sendId: "s1", text: "and this", images: [], queue: "followUp" });
      store.apply(stopped);
      store.goingAnswered("s1");
      store.goingBegins("s1", at);
      expect(says()).toEqual([1, 0, true]);
    });

    test("goes back to the box though the next message begins its turn right after", () => {
      const { store, says } = opened();
      store.markWorking();
      store.addGoing({ sendId: "s1", text: "/review", images: [], queue: "steering" });
      store.goingAnswered("s1");
      store.goingBegins("s1");
      store.sendStarted("wait", []);
      store.takeBackSent();
      store.apply(stopped);
      store.sendStarted("next", [], { taken: true });
      vi.advanceTimersByTime(60_000);
      expect(says()).toEqual([1, 0, true, "/review"]);
    });

    test("is not one whose turn is still to come, though a turn before it was stopped as well", () => {
      // The answer to this one waited for the end of a summary, which had stopped that turn.
      const { store, says } = opened();
      store.sendStarted("go on", []);
      store.setLine(false);
      store.apply(stopped);
      vi.setSystemTime(Date.now() + 12_000);
      store.sentTaken();
      expect(says()).toEqual([1, 0, true]);

      // And the file was asked for before this one began.
      const other = opened();
      other.store.addGoing({ sendId: "s1", text: "and this", images: [], queue: "steering" });
      other.store.apply(stopped);
      const lands = other.store.windowAsked();
      other.store.goingAnswered("s1");
      other.store.goingBegins("s1");
      expect(other.says()).toEqual([1, 0, true]);
      if (lands()) other.store.setWindow([], false, true);
      expect(other.says()).toEqual([1, 0, true]);
    });
  });

  test("a message whose own word was lost with the line stays until the file is read, though the chat went on past it", () => {
    const now = Date.now();
    const said = (text: string, at: number) => ({ role: "user", content: text, timestamp: at });
    const another = event({ type: "message_end", messageId: "u2", message: said("and this", now) });
    const cases: readonly (readonly [(store: ChatStore) => void, readonly string[]])[] = [
      [(store) => store.apply(another), ["go on", "and this"]],
      [(store) => store.sendStarted("and this", [], { taken: true }), ["go on", "and this"]],
      // A turn that began after it is over.
      [
        (store) => {
          store.apply(event({ type: "agent_start" }));
          store.apply(event({ type: "agent_end", messages: [], isTerminal: true }));
        },
        ["go on"],
      ],
    ];
    for (const [goesOn, stand] of cases) {
      const store = new ChatStore();
      const texts = () =>
        store
          .getSnapshot()
          .entries.map((entry) => (entry as { message: { content: unknown } }).message.content);
      store.sendStarted("go on", [], { taken: true });
      store.setLine(false);
      goesOn(store);
      expect(texts()).toEqual([...stand]);
      const file = stand.map((text, at) => fileEntry(`e${at}`, said(text, now - 5 + 5 * at)));
      store.setWindow(file, false, true);
      expect(texts()).toEqual([...stand]);
      store.dispose();
    }
  });

  test("a message sent before a choice or a `!` run that omp files first stands in the chat, once", () => {
    const users = (store: ChatStore) =>
      store
        .getSnapshot()
        .entries.filter((entry) => entry.type === "message" && entry.message.role === "user")
        .length;
    const filed = [
      {
        type: "model_change",
        id: "c1",
        parentId: null,
        timestamp: new Date(T + 50).toISOString(),
        model: "fake/other",
      } as unknown as SessionEntry,
      fileEntry("b1", {
        role: "bashExecution",
        command: "ls",
        output: "a.ts\n",
        exitCode: 0,
        cancelled: false,
        truncated: false,
        timestamp: T + 100,
      }),
    ];
    const store = new ChatStore();
    store.setWindow([], false, true);
    store.sendStarted("go", [], { taken: true });
    store.setWindow(filed, false, true);
    store.setWindow(filed, false, true);
    expect(users(store)).toBe(1);
    const message = { role: "user", content: "go", timestamp: T };
    store.apply(event({ type: "message_end", messageId: "m1", message }));
    store.setWindow(filed, false, true);
    expect(users(store)).toBe(1);
  });

  test("a message from the queue stays when the file is read before omp has written it there", () => {
    const store = new ChatStore();
    const reply = assistant([{ type: "text", text: "Done." }], T + 5_000);
    const filed = [
      fileEntry("u1", { role: "user", content: "go", timestamp: T }),
      fileEntry("a1", reply as unknown as Record<string, unknown>),
    ];
    store.setWindow(filed, false, true);
    // It waited since before the reply that it follows.
    const message = { role: "user", content: "and this", timestamp: T + 2_000 };
    store.apply(event({ type: "message_end", messageId: "m2", message }));
    store.setWindow(filed, false, true);
    expect(store.getSnapshot().entries).toHaveLength(3);
  });

  test("a turn counts from its newest message, also when one that had waited came in behind it", () => {
    vi.setSystemTime(T + 60_000);
    const store = new ChatStore();
    const said = (id: string, timestamp: number) =>
      fileEntry(id, { role: "user", content: id, timestamp });
    store.setWindow([said("u1", T + 30_000), said("u2", T)], false, true);
    store.setPhase("live");
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
      store.activityMark,
    );
    expect(store.getSnapshot().activity?.since).toBe(T + 30_000);
  });

  describe("a message whose turn is still to come stays, though a result was told that was not its own:", () => {
    const stopped = event({
      type: "prompt_result",
      requestId: "r1",
      agentInvoked: true,
      status: "aborted",
      sessionSettled: true,
    });
    /** A read of the file that was asked for while the chat was at rest comes now. */
    const staysOver = (store: ChatStore, read: () => boolean): boolean => {
      read();
      store.setWindow([], false, true);
      return store.getSnapshot().entries.length === 1;
    };

    test("one from before the chat was opened", () => {
      const store = new ChatStore();
      store.addGoing({ sendId: "s1", text: "go on", images: [], queue: "steering" });
      store.apply(stopped, true);
      store.setPhase("live");
      const read = store.windowAsked();
      store.goingAnswered("s1");
      store.goingBegins("s1");
      expect(staysOver(store, read)).toBe(true);
    });

    test("those of the turn that a summary stopped, one for each message in it", () => {
      const store = new ChatStore();
      store.setPhase("live");
      const read = store.windowAsked();
      store.sendStarted("go on", []);
      store.apply(event({ type: "agent_start" }));
      store.apply(event({ type: "agent_end", messages: [] }));
      store.apply(stopped);
      store.apply(stopped);
      store.apply(
        event({ type: "auto_compaction_start", reason: "threshold", action: "context-full" }),
      );
      store.sentTaken();
      expect(staysOver(store, read)).toBe(true);
    });
  });

  test("a message said while the chat is summed up stands once: in what waits, and in the chat as its turn comes", () => {
    const store = new ChatStore();
    const shown = () => {
      const { entries, queue } = store.getSnapshot();
      return [entries.length, queue.steering.length];
    };
    store.apply(
      event({ type: "auto_compaction_start", reason: "threshold", action: "context-full" }),
    );
    store.sendStarted("and on", []);
    expect(shown()).toEqual([1, 0]);
    store.apply(event({ type: "queue_update", steering: ["and on"], followUp: [] }));
    store.sentTaken();
    vi.runAllTimers();
    expect(shown()).toEqual([0, 1]);
    expect(store.getSnapshot().activity?.label).toBe("Compacting the chat");
    store.apply(event({ type: "queue_update", steering: [], followUp: [] }));
    store.apply(
      event({
        type: "message_end",
        messageId: "msg-1",
        message: { role: "user", content: "and on", timestamp: T },
      }),
    );
    vi.runAllTimers();
    expect(shown()).toEqual([1, 0]);
  });

  test("a command's output and omp's errors stay as notices until dismissed; its status lines pass as toasts", () => {
    const store = new ChatStore();
    store.apply(event({ type: "command_output", text: "Active tools: bash, read" }));
    store.apply(
      event({
        type: "notice",
        level: "error",
        message: "disk full",
        source: "session-persistence",
      }),
    );
    store.apply(event({ type: "ui_notify", message: "No open PRs", notifyType: "warning" }));
    expect(store.getSnapshot().notices.map(({ text, level }) => `${level}: ${text}`)).toEqual([
      "output: Active tools: bash, read",
      "error: session-persistence: disk full",
    ]);
    expect(store.getSnapshot().toast).toMatchObject({ text: "No open PRs", tone: "warning" });

    const [first] = store.getSnapshot().notices;
    if (first !== undefined) store.dismissNotice(first.id);
    expect(store.getSnapshot().notices.map((notice) => notice.text)).toEqual([
      "session-persistence: disk full",
    ]);
  });

  test("the same words again with nothing between are one notice; closing it names each time they were said", () => {
    const store = new ChatStore();
    const nothing = event({ type: "command_output", text: "Nothing to retry." });
    const shown = () => store.getSnapshot().notices.map(({ text }) => text);
    for (const seq of [7, 9, 12]) store.apply(nothing, true, seq);
    store.apply(event({ type: "command_output", text: "Active tools: bash" }), false, 13);
    store.apply(nothing, false, 14);
    expect(shown()).toEqual(["Nothing to retry.", "Active tools: bash", "Nothing to retry."]);
    expect(store.dismissNotice(store.getSnapshot().notices[0]?.id ?? 0)).toEqual([7, 9, 12]);
    expect(shown()).toEqual(["Active tools: bash", "Nothing to retry."]);
    // The page's own words have no number: closing them tells the server nothing.
    store.addNotice("omp stopped", "error");
    expect(store.dismissNotice(store.getSnapshot().notices.at(-1)?.id ?? 0)).toEqual([]);
  });

  test("a retry leaves no row; a warning said with every turn stands once, where it was said last", () => {
    const store = new ChatStore();
    const warning = event({
      type: "notice",
      level: "error",
      message: "disk full",
      source: "session-persistence",
    });
    const say = (words: string, timestamp: number) =>
      store.apply(
        event({
          type: "message_end",
          message: { role: "assistant", content: [{ type: "text", text: words }], timestamp },
        } as never),
      );
    say("One.", 1);
    store.apply(warning, false, 3);
    store.apply(
      event({ type: "command_output", text: "Retrying the last failed turn." }),
      false,
      4,
    );
    store.apply(event({ type: "command_output", text: "Active tools: bash" }), false, 5);
    say("Two.", 2);
    store.apply(warning, false, 6);
    const notices = store.getSnapshot().notices;
    expect(notices.map(({ text, seqs }) => [text, seqs])).toEqual([
      ["Active tools: bash", [5]],
      ["session-persistence: disk full", [3, 6]],
    ]);
    expect(notices[1]?.after).not.toBe(notices[0]?.after);
  });

  test("a chat's shared services are one row: a new one brings it to the newest place, the last one takes it away", () => {
    const store = new ChatStore();
    const service = (port: number, url: string | null = null) => ({
      id: `s${port}`,
      program: "python3",
      port,
      url,
    });
    const shown = () => store.getSnapshot().notices;
    store.setServices([service(3000)]);
    const [first] = shown();
    store.setServices([service(3000, "https://a/1")]);
    expect(shown()).toMatchObject([{ id: first?.id, services: [{ url: "https://a/1" }] }]);
    store.addNotice("omp stopped", "error");
    store.setServices([service(3000), service(3001)]);
    expect(shown().map(({ text }) => text)).toEqual([
      "omp stopped",
      "python3 is listening on ports 3000 and 3001. They open on your paired devices.",
    ]);
    store.setServices([service(3001)]);
    expect(shown().at(-1)?.text).toBe(
      "python3 is listening on port 3001. It opens on your paired devices.",
    );
    store.setServices([]);
    expect(shown().map(({ text }) => text)).toEqual(["omp stopped"]);
  });

  test("a command's output stays where it came as the chat goes on: after the reply being written then", () => {
    const store = new ChatStore();
    const said = (text: string, timestamp: number) => ({
      role: "assistant",
      content: [{ type: "text", text }],
      timestamp,
    });
    const rows = () =>
      buildRows(store.getSnapshot()).map((row) =>
        row.kind === "notice"
          ? row.notice.text
          : row.kind === "stream"
            ? "being written"
            : row.key.replace(/^m:(\w+):/, "$1 "),
      );
    store.apply(event({ type: "command_output", text: "nothing said yet" }));
    store.apply(event({ type: "message_start", message: said("One", 1) }));
    store.apply(event({ type: "command_output", text: "asked meanwhile" }));
    expect(rows()).toEqual(["being written", "nothing said yet", "asked meanwhile"]);
    store.addNotice("omp stopped", "error");
    store.apply(event({ type: "message_end", messageId: "r1", message: said("One.", 1) }));
    store.apply(event({ type: "command_output", text: "asked after it" }));
    store.apply(event({ type: "message_start", message: said("Two", 2) }));
    store.apply(event({ type: "message_end", messageId: "r2", message: said("Two.", 2) }));
    // What the page says of the chat as it is now stays under everything.
    expect(rows()).toEqual([
      "nothing said yet",
      "assistant 1",
      "asked meanwhile",
      "asked after it",
      "assistant 2",
      "omp stopped",
    ]);
    // A chat that opens: what omp prints before its messages came is not older than them.
    const opened = new ChatStore();
    opened.apply(event({ type: "command_output", text: "mounted" }));
    const saved = { type: "message", id: "a", parentId: null, message: said("Old", 1) };
    opened.setWindow([saved as unknown as SessionEntry], true);
    expect(buildRows(opened.getSnapshot())).toMatchObject([
      { kind: "entry" },
      { notice: { text: "mounted" } },
    ]);
  });

  test("a status line too long for a toast, or on several lines, is a dim row; a long warning or error is a notice", () => {
    const store = new ChatStore();
    const tools = Array.from({ length: 40 }, (_, index) => `mcp__notion_tool_${index}`).join(", ");
    store.apply(
      event({ type: "notice", level: "info", message: `mounted ${tools}`, source: "mcp" }),
    );
    store.apply(event({ type: "notice", level: "warning", message: "first line\nsecond line" }));
    store.toast(`Could not open a new window. ${"refused ".repeat(30)}.`, "error");
    expect(store.getSnapshot().toast).toBeNull();
    expect(store.getSnapshot().notices.map((notice) => notice.level)).toEqual([
      "status",
      "warning",
      "error",
    ]);
    expect(store.getSnapshot().notices[0]?.text).toBe(`mcp: mounted ${tools}`);

    store.apply(event({ type: "ui_notify", message: "Reloaded" }));
    expect(store.getSnapshot().toast).toMatchObject({ text: "Reloaded", tone: "info" });
    expect(store.getSnapshot().notices).toHaveLength(3);
  });

  test("a provider that is signed out stays in the chat until it is closed, whoever says it", () => {
    const store = new ChatStore();
    const omp =
      "Anthropic (Claude Pro/Max) account me@example.com was signed out automatically. Run /login to sign in again.";
    store.apply(event({ type: "notice", level: "warning", message: omp, source: "auth" }));
    store.apply(event({ type: "ui_notify", message: signedOutWords("Claude") }));
    expect(store.getSnapshot().toast).toBeNull();
    expect(store.getSnapshot().notices.map(({ text }) => text)).toEqual([
      omp,
      signedOutWords("Claude"),
    ]);
  });

  test("one toast at a time: a newer one takes its place, and only its own time ends it", () => {
    const store = new ChatStore();
    store.apply(event({ type: "ui_notify", message: "Reloaded" }));
    const first = store.getSnapshot().toast;
    store.apply(event({ type: "notice", level: "info", message: "Saved", source: "btw-history" }));
    const second = store.getSnapshot().toast;
    expect(second).toMatchObject({ text: "btw-history: Saved", tone: "info" });

    // The replaced toast's timer ends nothing; the shown one's does.
    if (first !== null) store.dismissToast(first.id);
    expect(store.getSnapshot().toast).toBe(second);
    if (second !== null) store.dismissToast(second.id);
    expect(store.getSnapshot().toast).toBeNull();

    // A toast after a dismissal gets a new id, so an old timer cannot end it.
    store.toast("Only one role model available", "info");
    const third = store.getSnapshot().toast;
    expect(third?.id).not.toBe(first?.id);
    if (first !== null) store.dismissToast(first.id);
    expect(store.getSnapshot().toast).toBe(third);
  });

  test("omp's roster and its subagent events make one row per agent, in spawn order, with the latest progress", () => {
    const store = new ChatStore();
    const progress = (id: string, status: string, tokens: number) => ({
      index: 0,
      id,
      agent: "task",
      agentSource: "bundled",
      status,
      task: "t",
      recentTools: [],
      recentOutput: [],
      toolCount: 1,
      requests: 1,
      tokens,
      cost: 0,
      durationMs: 10,
    });
    store.setAgents([
      {
        id: "Before",
        index: 1,
        agent: "task",
        agentSource: "bundled",
        status: "running",
        lastUpdate: 1,
      },
    ] as never);
    store.apply(
      event({
        type: "subagent_lifecycle",
        payload: {
          id: "First",
          index: 0,
          agent: "task",
          agentSource: "bundled",
          status: "started",
        },
      }),
    );
    store.apply(
      event({
        type: "subagent_progress",
        payload: {
          index: 0,
          agent: "task",
          agentSource: "bundled",
          task: "t",
          sessionFile: "/s/First.jsonl",
          progress: progress("First", "running", 15),
        },
      }),
    );
    // Progress waits for the frame, as streaming does.
    vi.advanceTimersToNextFrame();
    expect(store.getSnapshot().agents.map((agent) => `${agent.id} ${agent.status}`)).toEqual([
      "First running",
      "Before running",
    ]);
    expect(store.getSnapshot().agents[0]?.progress?.tokens).toBe(15);

    store.apply(
      event({
        type: "subagent_lifecycle",
        payload: {
          id: "First",
          index: 0,
          agent: "task",
          agentSource: "bundled",
          status: "aborted",
        },
      }),
    );
    vi.advanceTimersToNextFrame();
    // Ended, it goes under the one that still runs, and keeps what it reported last, and the file it wrote.
    const [before, first] = store.getSnapshot().agents;
    expect(before?.id).toBe("Before");
    expect(first).toMatchObject({ status: "aborted", sessionFile: "/s/First.jsonl" });
    expect(first?.progress?.tokens).toBe(15);
  });

  test("the todo list is the state's at first, then what each todo result says; a failed todo call leaves it", () => {
    const store = new ChatStore();
    const board = (status: string) => [
      {
        name: "Plan",
        tasks: [
          { content: "Write the thing", status },
          { content: "Test the thing", status: "pending" },
        ],
      },
    ];
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, todoPhases: board("pending") } as never,
      store.activityMark,
    );
    expect(store.getSnapshot().todos[0]?.tasks[0]?.status).toBe("pending");

    const end = (toolName: string, phases: unknown, isError = false) =>
      event({
        type: "tool_execution_end",
        toolCallId: `call-${toolName}-${String(isError)}`,
        toolName,
        isError,
        result: { content: [], details: { phases } },
      });
    store.apply(end("todo", board("completed")));
    expect(store.getSnapshot().todos[0]?.tasks[0]?.status).toBe("completed");
    store.apply(end("todo", board("abandoned"), true));
    store.apply(end("bash", board("abandoned")));
    expect(store.getSnapshot().todos[0]?.tasks[0]?.status).toBe("completed");
    // A state read without a todo list leaves the one shown.
    store.setState({ queuedMessages: { steering: [], followUp: [] } } as never, store.activityMark);
    expect(store.getSnapshot().todos).toHaveLength(1);
  });

  test("a state read asked before a message reached omp's queue does not take it from view", () => {
    const store = new ChatStore();
    const state = (steering: readonly string[]) =>
      ({
        queuedMessages: { steering, followUp: [], liveSteered: 0 },
        isStreaming: true,
        model: { provider: "one", id: "old", name: "Old" },
        thinkingLevel: "low",
      }) as never;
    const queued = (steering: readonly string[]) =>
      event({ type: "queue_update", steering, followUp: [], liveSteered: 0 });
    store.apply(event({ type: "agent_start" }));
    // The link came back: the page asks for the chat's state and sends the message it kept, right after each other.
    const asked = store.activityMark;
    store.addGoing({ sendId: "s1", text: "and this", images: [], queue: "steering" });
    store.apply(queued(["and this"]));
    store.setThinkingLevel("high");
    store.setState(state([]), asked);
    expect(store.getSnapshot().queue.steering).toEqual(["and this"]);
    expect(store.getSnapshot().going).toEqual([]);
    // What nothing changed since is the read's.
    expect(store.getSnapshot().thinkingLevel).toBe("high");
    expect(store.getSnapshot().model?.id).toBe("old");
    // A read asked since counts: its turn came while the page heard nothing.
    store.setState(state([]), store.activityMark);
    expect(store.getSnapshot().queue.steering).toEqual([]);
  });

  test("a message that a state read finds in omp's queue is on its way no more", () => {
    const store = new ChatStore();
    store.apply(event({ type: "agent_start" }));
    store.addGoing({ sendId: "s1", text: "and this", images: [], queue: "steering" });
    store.setState(
      {
        queuedMessages: { steering: ["and this"], followUp: [], liveSteered: 0 },
        isStreaming: true,
      } as never,
      store.activityMark,
    );
    expect(store.getSnapshot().going).toEqual([]);
    expect(store.getSnapshot().queue.steering).toEqual(["and this"]);
  });

  test("a state read says whether omp works and compacts, unless a turn or a compaction started or ended after it was asked", () => {
    const store = new ChatStore();
    const read = (isStreaming: boolean, isCompacting = false) =>
      ({ queuedMessages: { steering: [], followUp: [] }, isStreaming, isCompacting }) as never;
    // Opened in the middle of a turn, or its start lost in a reconnect: the read shows omp working.
    store.setState(read(true), store.activityMark);
    expect(store.getSnapshot().working).toBe(true);
    expect(store.getSnapshot().activity).not.toBeNull();
    // A read asked before the turn ended that answers after the end is older than the end: it changes nothing.
    const asked = store.activityMark;
    store.apply(event({ type: "agent_end", messages: [] }));
    store.setState(read(true), asked);
    expect(store.getSnapshot().working).toBe(false);
    // A turn whose end was lost: the read ends it.
    store.apply(event({ type: "agent_start" }));
    store.setState(read(false), store.activityMark);
    expect(store.getSnapshot().working).toBe(false);
    expect(store.getSnapshot().activity).toBeNull();
    // A compaction whose end was lost ends with a read too.
    store.setState(read(false, true), store.activityMark);
    expect(store.getSnapshot().activity).not.toBeNull();
    store.setState(read(false), store.activityMark);
    expect(store.getSnapshot().activity).toBeNull();
  });

  test("a turn found running when omp refused a prompt as busy outlasts a read asked before it was found", () => {
    const store = new ChatStore();
    const asked = store.activityMark;
    store.markWorking();
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: false } as never,
      asked,
    );
    expect(store.getSnapshot().working).toBe(true);
  });

  test("a read asked before a replay that holds a compaction, not the turn's start, still says omp works (#2768)", () => {
    const store = new ChatStore();
    const read = (isStreaming: boolean, isCompacting: boolean) =>
      ({ queuedMessages: { steering: [], followUp: [] }, isStreaming, isCompacting }) as never;
    // Opened in the middle of a long turn: the state is asked with the subscription, and the replay that comes first
    // holds a compaction but not the turn's start.
    const asked = store.activityMark;
    store.apply(
      event({ type: "auto_compaction_start", reason: "threshold", action: "context-full" }),
    );
    store.apply(
      event({
        type: "auto_compaction_end",
        action: "context-full",
        aborted: false,
        willRetry: false,
      }),
    );
    store.setState(read(true, true), asked);
    expect(store.getSnapshot().working).toBe(true);
    // The compaction's end came after the read was asked: the compaction is over.
    expect(store.getSnapshot().activity?.label).not.toBe("Compacting the chat");
    // A turn's end in the replay still outranks a read asked before it.
    const later = store.activityMark;
    store.apply(event({ type: "agent_end", messages: [] }));
    store.setState(read(true, false), later);
    expect(store.getSnapshot().working).toBe(false);
  });

  test("in a chat from before omp 19.1, omp's answer to a write of xd://propose waits for review under the model's name; a failed write or another file does not", () => {
    const store = new ChatStore();
    const write = (id: string, path: string, details: unknown, isError = false) => {
      store.apply(
        event({
          type: "tool_execution_start",
          toolCallId: id,
          toolName: "write",
          args: { path, content: "fix-the-login" },
        }),
      );
      store.apply(
        event({
          type: "tool_execution_end",
          toolCallId: id,
          toolName: "write",
          isError,
          result: { content: [], details },
        }),
      );
    };
    const proposed = {
      xdev: { tool: "propose", inner: { planFilePath: "local://fix-the-login-plan.md" } },
    };
    write("plain", "notes.md", {});
    write("refused", "xd://propose", proposed, true);
    expect(store.getSnapshot().proposal).toBeNull();

    write("proposal", "xd://propose", proposed);
    expect(store.getSnapshot().proposal).toEqual({
      planFilePath: "local://fix-the-login-plan.md",
      title: "fix-the-login",
    });
    store.clearProposal();
    expect(store.getSnapshot().proposal).toBeNull();

    const goal = {
      id: "g",
      objective: "Ship",
      status: "paused",
      tokensUsed: 0,
      timeUsedSeconds: 0,
      createdAt: 0,
      updatedAt: 0,
    };
    store.apply(event({ type: "goal_updated", goal }));
    expect(store.getSnapshot().goal?.status).toBe("paused");
    store.apply(event({ type: "goal_updated", goal: null }));
    expect(store.getSnapshot().goal).toBeNull();
  });

  test("omp 19.1's `propose`, run inside `bash` or as a tool, waits for review under its title; a `propose` that failed does not, whatever the shell said", () => {
    const store = new ChatStore();
    const plan = {
      planFilePath: "local://fix-the-login-plan.md",
      title: "fix-the-login",
      planExists: true,
    };
    const run = (id: string, toolName: string, details: unknown, isError = false) => {
      store.apply(event({ type: "tool_execution_start", toolCallId: id, toolName, args: {} }));
      store.apply(
        event({
          type: "tool_execution_end",
          toolCallId: id,
          toolName,
          isError,
          result: { content: [], details },
        }),
      );
    };
    const record = (exitCode: number) => ({
      tool: "propose",
      mode: "execute",
      exitCode,
      inner: plan,
    });
    run("help", "bash", { toolCommands: [{ tool: "propose", mode: "help", exitCode: 0 }] });
    run("failed", "bash", { toolCommands: [record(1)] });
    run("refused", "propose", plan, true);
    expect(store.getSnapshot().proposal).toBeNull();

    // The shell's own status is not the proposal's: `propose x; false` submitted the plan.
    run(
      "in-bash",
      "bash",
      { toolCommands: [{ tool: "todo", mode: "execute", exitCode: 0 }, record(0)] },
      true,
    );
    expect(store.getSnapshot().proposal).toEqual({
      planFilePath: "local://fix-the-login-plan.md",
      title: "fix-the-login",
    });
    store.clearProposal();
    run("direct", "propose", { ...plan, title: "Fix the login" });
    expect(store.getSnapshot().proposal?.title).toBe("Fix the login");

    // Read from the chat's file, as a page opened after a restart does.
    const read = new ChatStore();
    read.setWindow(
      [
        fileEntry("a1", {
          ...assistant([
            {
              type: "toolCall",
              id: "c",
              name: "bash",
              arguments: { command: "propose fix-the-login" },
            },
          ]),
          stopReason: "toolUse",
        }),
        fileEntry("r1", {
          role: "toolResult",
          toolCallId: "c",
          toolName: "bash",
          content: [{ type: "text", text: "Plan ready for review." }],
          details: { toolCommands: [record(0)] },
          isError: false,
          timestamp: T + 1,
        }),
      ],
      false,
    );
    expect(read.getSnapshot().proposal?.planFilePath).toBe("local://fix-the-login-plan.md");
  });

  test("a plan in the chat's file that the person has not answered waits for review when the file is read; one answered by a message, or set aside here, does not come back", () => {
    const call = (id: string) => ({
      ...assistant([
        {
          type: "toolCall",
          id,
          name: "write",
          arguments: { path: "xd://propose", content: "fix-the-login" },
        },
      ]),
      stopReason: "toolUse",
    });
    const answer = (id: string, isError = false) => ({
      role: "toolResult",
      toolCallId: id,
      toolName: "write",
      content: [{ type: "text", text: "Plan submitted for review." }],
      details: {
        xdev: { tool: "propose", inner: { planFilePath: "local://fix-the-login-plan.md" } },
      },
      isError,
      timestamp: T + 1,
    });
    const proposed = [fileEntry("a1", call("p1")), fileEntry("r1", answer("p1"))];
    const plan = { planFilePath: "local://fix-the-login-plan.md", title: "fix-the-login" };

    // A page opened after the server restarted: no event of the plan, only the file.
    const opened = new ChatStore();
    opened.setWindow(proposed, false);
    expect(opened.getSnapshot().proposal).toEqual(plan);
    // Set aside here (Keep planning), a window read again after a turn does not bring it back.
    opened.clearProposal();
    opened.setWindow(proposed, false);
    expect(opened.getSnapshot().proposal).toBeNull();

    // The person wrote after it: answered.
    const answered = new ChatStore();
    answered.setWindow(
      [...proposed, fileEntry("u1", { role: "user", content: "Plan more", timestamp: T + 2 })],
      false,
    );
    expect(answered.getSnapshot().proposal).toBeNull();

    // What the app told the chat meanwhile is no answer.
    const told = new ChatStore();
    const notice = withAppNotice("tests", "A thread was closed.");
    const news = fileEntry("u1", { role: "user", content: notice, timestamp: T + 2 });
    told.setWindow([...proposed, news], false);
    expect(told.getSnapshot().proposal).toEqual(plan);
    // Answered in words on another device: heard as it is said, or read once the line is back.
    const said = { role: "user", content: "Plan more", timestamp: T + 3 };
    const missed = new ChatStore();
    for (const store of [told, missed]) {
      store.setPhase("live");
      store.setWindow([...proposed, news], false);
    }
    told.apply(event({ type: "message_end", message: said, messageId: "m1" }));
    missed.setWindow([...proposed, news, fileEntry("u2", said)], false);
    expect([told, missed].map((store) => store.getSnapshot().proposal)).toEqual([null, null]);

    // Approved on another device: omp left plan mode for it, and may still begin the work.
    const approved = new ChatStore();
    approved.setPlanMode({ available: true, enabled: true });
    approved.setWindow(proposed, false);
    expect(approved.getSnapshot().proposal).toEqual(plan);
    approved.apply(event({ type: "plan_mode_changed", available: true, enabled: false }));
    expect(approved.getSnapshot().proposal).toBeNull();

    // omp refused the write: nothing to review.
    const refused = new ChatStore();
    refused.setWindow([fileEntry("a2", call("p2")), fileEntry("r2", answer("p2", true))], false);
    expect(refused.getSnapshot().proposal).toBeNull();
  });

  test("the level picked shows on a page opened since, not the one omp found for the last message", () => {
    const store = new ChatStore();
    const state = { queuedMessages: { steering: [], followUp: [] }, thinkingLevel: "medium" };
    store.setState({ ...state, configuredThinkingLevel: "auto" } as never, store.activityMark);
    expect(store.getSnapshot().thinkingLevel).toBe("auto");
    store.setState(state as never, store.activityMark);
    expect(store.getSnapshot().thinkingLevel).toBe("medium");
  });

  test("a sign-in's page to open is kept until the sign-in ends, without omp's local link; the latest page wins", () => {
    const store = new ChatStore();
    store.apply(event({ type: "ui_open_url", url: "https://example.test/auth?state=1" }));
    expect(store.getSnapshot().signIn).toEqual({ url: "https://example.test/auth?state=1" });
    store.apply(
      event({
        type: "ui_open_url",
        url: "https://example.test/auth?state=2",
        launchUrl: "http://127.0.0.1:1455/start",
        instructions: "Paste the code it shows.",
      }),
    );
    expect(store.getSnapshot().signIn).toEqual({
      url: "https://example.test/auth?state=2",
      instructions: "Paste the code it shows.",
    });
    store.clearSignIn();
    expect(store.getSnapshot().signIn).toBeNull();
  });

  test("the working row keeps its object while its line is unchanged, so streaming frames do not redraw it", () => {
    const store = new ChatStore();
    store.apply(event({ type: "agent_start" }));
    store.apply(event({ type: "message_start", messageId: "m", message: assistant([]) }));
    store.apply(
      event({
        type: "message_update",
        messageId: "m",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_start", contentIndex: 0 },
      }),
    );
    vi.runAllTimers();
    const writing = store.getSnapshot().activity;
    expect(writing?.label).toBe("Writing");
    store.apply(
      event({
        type: "message_update",
        messageId: "m",
        message: { role: "assistant" },
        assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: "more" },
      }),
    );
    vi.runAllTimers();
    expect(store.getSnapshot().activity).toBe(writing);
  });

  test("a `!` run shows running, then ends with omp's result, also before the chat's file exists", () => {
    const store = new ChatStore();
    const shell = (status: "running" | "ended", result?: Record<string, unknown>) =>
      ({
        kind: "shell",
        method: "bash",
        input: "echo hi",
        status,
        startedAt: T,
        ...(result === undefined ? {} : { result }),
      }) as unknown as ChatSessionEvent;
    store.expectShell("echo hi", true);
    store.apply(shell("running"));
    expect(store.getSnapshot().shell).toMatchObject({ input: "echo hi", excludeFromContext: true });

    store.apply(
      shell("ended", { output: "hi\n", exitCode: 0, cancelled: false, truncated: false }),
    );
    const { shell: running, entries } = store.getSnapshot();
    expect(running).toBeNull();
    expect(entries.map((entry) => entry.type === "message" && entry.message)).toEqual([
      expect.objectContaining({
        role: "bashExecution",
        command: "echo hi",
        output: "hi\n",
        exitCode: 0,
        excludeFromContext: true,
      }),
    ]);
  });

  test("an ended run the file already holds is not added again (a replay of the server's earlier events)", () => {
    const store = new ChatStore();
    store.setWindow(
      [
        fileEntry("b1", {
          role: "bashExecution",
          command: "ls",
          output: "a.ts\n",
          exitCode: 0,
          cancelled: false,
          truncated: false,
          timestamp: T + 900,
        }),
      ],
      false,
    );
    store.apply({
      kind: "shell",
      method: "bash",
      input: "ls",
      status: "ended",
      startedAt: T,
      result: { output: "a.ts\n", exitCode: 0, cancelled: false, truncated: false },
    } as unknown as ChatSessionEvent);
    expect(store.getSnapshot().entries.map((entry) => entry.id)).toEqual(["b1"]);
  });

  test("a run told again from before what the window shows is not put at the chat's end, whichever comes first", () => {
    const older = {
      kind: "shell",
      method: "bash",
      input: "ls",
      status: "ended",
      startedAt: T,
      result: { output: "a.ts\n", exitCode: 0, cancelled: false, truncated: false },
    } as unknown as ChatSessionEvent;
    const window = [fileEntry("u1", { role: "user", content: "later", timestamp: T + 5_000 })];
    const ids = (store: ChatStore) => store.getSnapshot().entries.map((entry) => entry.id);
    const after = new ChatStore();
    after.setWindow(window, true);
    after.apply(older, true);
    vi.runAllTimers();
    expect(ids(after)).toEqual(["u1"]);

    const before = new ChatStore();
    before.apply(older, true);
    before.setWindow(window, true);
    expect(ids(before)).toEqual(["u1"]);

    // One after all of it stands there: a new chat's file is not written until the first reply.
    const last = new ChatStore();
    last.setWindow(window, true);
    last.apply({ ...older, startedAt: T + 9_000 } as ChatSessionEvent, true);
    vi.runAllTimers();
    expect(ids(last)).toHaveLength(2);
  });

  test("an extension's widget shows without colour codes, moves to the end when set again, and goes when cleared, when the chat's process ends, or when the state read at open lacks it (#2842)", () => {
    const store = new ChatStore();
    const widgets = () =>
      store
        .getSnapshot()
        .widgets.map((widget) => `${widget.placement} ${widget.key}: ${widget.lines.join(" | ")}`);
    // The store publishes a live event at the next frame.
    const settle = () => vi.advanceTimersToNextFrame();
    store.apply(
      event({
        type: "ui_widget",
        widgetKey: "notes",
        widgetLines: ["\u001b[36m📎 2 blocks from Lab notes\u001b[39m"],
      }),
    );
    store.apply(
      event({
        type: "ui_widget",
        widgetKey: "hint",
        widgetLines: ["Below"],
        widgetPlacement: "belowEditor",
      }),
    );
    settle();
    expect(widgets()).toEqual([
      "aboveEditor notes: 📎 2 blocks from Lab notes",
      "belowEditor hint: Below",
    ]);

    // Set again: its new lines, at the end, as omp's terminal orders them; a widget may name the app it belongs to.
    store.apply(
      event({
        type: "ui_widget",
        widgetKey: "notes",
        widgetLines: ["one", "two"],
        widgetHost: "siyuan",
      }),
    );
    settle();
    expect(widgets()).toEqual(["belowEditor hint: Below", "aboveEditor notes: one | two"]);
    expect(store.getSnapshot().widgets.map((widget) => widget.host)).toEqual([undefined, "siyuan"]);

    // No lines clear it.
    store.apply(event({ type: "ui_widget", widgetKey: "hint" }));
    settle();
    expect(widgets()).toEqual(["aboveEditor notes: one | two"]);

    // The state the server keeps, read when the chat opens, replaces what this page had.
    store.restoreUiState([
      { type: "ui_status", statusKey: "build", statusText: "Running" },
      {
        type: "ui_widget",
        widgetKey: "build",
        widgetLines: ["Building…"],
        widgetPlacement: "belowEditor",
      },
    ]);
    expect(widgets()).toEqual(["belowEditor build: Building…"]);

    // The process that ran the extensions ended: nothing of theirs shows.
    store.apply({ kind: "process", status: "exited" } as unknown as ChatSessionEvent);
    settle();
    expect(widgets()).toEqual([]);
  });
});

describe("what is told while an older answer is on its way", () => {
  const state = (steering: string[], isStreaming = false) =>
    ({ queuedMessages: { steering, followUp: [], liveSteered: 0 }, isStreaming }) as never;

  test("an older word of the queue, told again as the chat opens, takes nothing of the newer one away", () => {
    const store = new ChatStore();
    const queue = (...steering: string[]) =>
      event({ type: "queue_update", steering, followUp: [], liveSteered: 0 });
    store.apply(queue("one"), true);
    store.apply(queue("one", "two"));
    store.setPhase("live");
    expect(store.getSnapshot().queue.steering).toEqual(["one", "two"]);
  });

  test("a subagent that began since the list was asked for stays when the list comes", () => {
    const store = new ChatStore();
    store.setPhase("live");
    const asked = store.activityMark;
    const payload = { id: "Helper1", index: 0, agent: "task", agentSource: "bundled" };
    store.apply(event({ type: "subagent_lifecycle", payload: { ...payload, status: "started" } }));
    store.setAgents([], 0, asked);
    expect(store.getSnapshot().agents.map(({ id }) => id)).toEqual(["Helper1"]);
    store.setAgents([], 0, store.activityMark);
    expect(store.getSnapshot().agents).toEqual([]);
  });

  test("a result told as the line is back is the one of a message asked for again just then, not of one a while later", () => {
    vi.useFakeTimers();
    try {
      for (const [later, box] of [
        [2_000, ["go on"]],
        [10_000, []],
      ] as const) {
        const store = new ChatStore();
        const back: string[] = [];
        store.onSendDropped(({ text }) => back.push(text));
        store.setPhase("live");
        store.addGoing({ sendId: "s1", text: "go on", images: [], queue: "steering" });
        store.setLine(false);
        store.apply(
          event({ type: "prompt_result", requestId: "r1", agentInvoked: true, status: "aborted" }),
        );
        store.setLine(true);
        vi.advanceTimersByTime(later);
        store.goingAnswered("s1");
        store.goingBegins("s1");
        expect(back).toEqual(box);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  test("a message that waited for a summary does not get the result of the turn before it", () => {
    vi.useFakeTimers();
    try {
      const store = new ChatStore();
      const back: string[] = [];
      store.onSendDropped(({ text }) => back.push(text));
      store.setPhase("live");
      store.addGoing({ sendId: "s1", text: "go on", images: [], queue: "steering" });
      store.apply(
        event({ type: "prompt_result", requestId: "r1", agentInvoked: true, status: "aborted" }),
      );
      vi.advanceTimersByTime(10_000);
      store.goingAnswered("s1");
      store.goingBegins("s1");
      store.setState(state([]), store.activityMark);
      if (store.windowAsked()()) store.setWindow([], false, true);
      expect(back).toEqual([]);
      expect(store.getSnapshot().entries).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a message omp has stays above the box while its turn is prepared, when the chat works already", () => {
    vi.useFakeTimers();
    try {
      const store = new ChatStore();
      store.setPhase("live");
      store.setState(state([], true), store.activityMark);
      store.addGoing({ sendId: "s1", text: "go on", images: [], queue: "steering" });
      store.goingAnswered("s1");
      store.goingBegins("s1");
      const waits = () => store.getSnapshot().going.length;
      vi.advanceTimersByTime(1_000);
      store.apply(event({ type: "thinking_level_changed", thinkingLevel: "low" }));
      vi.advanceTimersByTime(9_000);
      expect(waits()).toBe(1);
      store.apply(event({ type: "agent_start" }));
      vi.advanceTimersByTime(2_000);
      expect(waits()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("since when a chat found at work is", () => {
  const user = (id: string, text: string, at: number) =>
    fileEntry(id, { role: "user", content: text, timestamp: at });
  const calls = (id: string, at: number) =>
    fileEntry(id, {
      ...assistant([{ type: "toolCall", id: "c1", name: "bash", arguments: {} }], at),
      stopReason: "toolUse",
    });
  const since = (entries: SessionEntry[]) => {
    const store = new ChatStore();
    store.setWindow(entries, false, true);
    store.setPhase("live");
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
      store.activityMark,
    );
    return store.getSnapshot().activity?.since;
  };
  const word = '<app-notice source="restart">\nomp ended.\n</app-notice>';

  test("the message after a tool that omp ended in, not the one before it", () => {
    expect(since([user("e1", "one", T), calls("e2", T + 1), user("e3", "two", T + 5_000)])).toBe(
      T + 5_000,
    );
  });

  test("the app's word that omp was started anew, though the tool had its result", () => {
    const result = fileEntry("e3", {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [],
      isError: false,
      timestamp: T + 2,
    });
    expect(
      since([user("e1", "one", T), calls("e2", T + 1), result, user("e4", word, T + 5_000)]),
    ).toBe(T + 5_000);
    // A message that was only sent into the turn began none.
    expect(
      since([user("e1", "one", T), calls("e2", T + 1), result, user("e4", "and", T + 5_000)]),
    ).toBe(T);
  });

  test("the message before a reply that looked cut off and is gone on with", () => {
    const store = new ChatStore();
    const process = (status: string) =>
      store.apply({ kind: "process", status, startedAt: T } as never);
    const begins = {
      type: "message_start",
      messageId: "m1",
      message: assistant([{ type: "text", text: "Half" }], T + 10),
    } as const;
    store.setWindow([user("e1", "one", T)], false, true);
    store.setPhase("live");
    store.apply(event(begins));
    process("exited");
    process("ready");
    store.setState(
      { queuedMessages: { steering: [], followUp: [] }, isStreaming: true } as never,
      store.activityMark,
    );
    store.apply(event(begins));
    expect(store.getSnapshot().activity?.since).toBe(T);
  });
});

test("a chat whose turn began unheard, as the server was started anew, counts from its message in the file", () => {
  const store = new ChatStore();
  const sentAt = Date.now() - 5_000;
  store.setWindow([], false, true);
  store.setPhase("live");
  store.sendStarted("go on", [], { taken: true, at: sentAt });
  store.setWindow(
    [fileEntry("e1", { role: "user", content: "go on", timestamp: sentAt })],
    false,
    true,
  );
  expect(store.getSnapshot().activity?.since).toBe(sentAt);
});

describe("applyDelta", () => {
  test("a tool call being written shows as a placeholder and becomes the full call at its end", () => {
    const started = applyDelta(assistant([{ type: "text", text: "Let me look." }]), {
      type: "toolcall_start",
      contentIndex: 1,
    });
    expect(started.content[1]).toMatchObject({ type: "toolCall", name: "writing a tool call…" });
    const call = {
      type: "toolCall",
      id: "call-1",
      name: "read",
      arguments: { path: "a.ts" },
    } as const;
    const ended = applyDelta(started, { type: "toolcall_end", contentIndex: 1, toolCall: call });
    expect(ended.content).toEqual([{ type: "text", text: "Let me look." }, call]);
  });

  test("thinking deltas add up, and the end of a block sets its final text", () => {
    let message = applyDelta(assistant([]), { type: "thinking_start", contentIndex: 0 });
    message = applyDelta(message, { type: "thinking_delta", contentIndex: 0, delta: "First, " });
    message = applyDelta(message, { type: "thinking_delta", contentIndex: 0, delta: "read." });
    expect(message.content[0]).toEqual({ type: "thinking", thinking: "First, read." });
    message = applyDelta(message, {
      type: "thinking_end",
      contentIndex: 0,
      content: "First, read the file.",
    });
    expect(message.content[0]).toEqual({ type: "thinking", thinking: "First, read the file." });
  });
});
