/** What a chat showed when it was seen last is there when it is opened again, and nothing of it twice (`takeUp`). */

import type { ChatSessionEvent } from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { KnownAgent } from "../agents/endedAgent";
import type { ChatLeft } from "./asLeft";
import { buildRows } from "./rows";
import { ChatStore } from "./store";

const T = 1_790_000_000_000;
const PICTURE = { type: "image" as const, data: "cGljdHVyZQ==", mimeType: "image/png" };

const user = (text: string, timestamp: number, images: readonly object[] = []) => ({
  role: "user",
  content: [{ type: "text", text }, ...images],
  timestamp,
});
const reply = (text: string, timestamp: number, stopReason = "stop") => ({
  role: "assistant",
  content: [{ type: "text", text }],
  stopReason,
  timestamp,
});
/** An entry of the chat's file. */
const entry = (id: string, message: object): SessionEntry =>
  ({
    type: "message",
    id,
    parentId: null,
    timestamp: new Date(T).toISOString(),
    message,
  }) as unknown as SessionEntry;
const event = (value: object): ChatSessionEvent =>
  ({ kind: "event", event: value }) as unknown as ChatSessionEvent;
const ended = (message: object) => event({ type: "message_end", messageId: "m", message });
const started = (message: object) => event({ type: "message_start", messageId: "m", message });
const delta = (text: string) =>
  event({
    type: "message_update",
    messageId: "m",
    message: { role: "assistant" },
    assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: text },
  });
const state = (isStreaming: boolean, followUp: readonly string[] = []) =>
  ({ queuedMessages: { steering: [], followUp, liveSteered: 0 }, isStreaming }) as never;

const text = (message: unknown): string => {
  const { content } = message as { content: string | { type: string; text?: string }[] };
  return typeof content === "string" ? content : content.map((part) => part.text ?? "").join("");
};
/** All that is said on the screen, from the top: the messages, the reply being written, then what waits in the queue. */
const shown = (store: ChatStore): string[] => {
  const { entries, stream, queue, going } = store.getSnapshot();
  return [
    ...entries.map((each) => text((each as { message: unknown }).message)),
    ...(stream === null ? [] : [text(stream)]),
    ...[...queue.steering, ...queue.followUp, ...going.map((each) => each.text)].map(
      (waits) => `waits: ${waits}`,
    ),
  ];
};
const rowsOf = (store: ChatStore) =>
  buildRows(store.getSnapshot()).map((row) =>
    row.kind === "entry" || row.kind === "stream" ? row.key : row.kind,
  );

const FILE = [entry("u0", user("hello", T)), entry("a0", reply("Hi.", T + 1))];

/** The chat as a device shows it, open and at rest. */
function open(entries = FILE): ChatStore {
  const store = new ChatStore();
  store.setWindow(entries, false);
  return store;
}
/** The app is ended: what it kept, as it is read again. */
const kept = (store: ChatStore): ChatLeft => {
  const { left } = store;
  if (left === null) throw new Error("nothing was left");
  return JSON.parse(JSON.stringify(left)) as ChatLeft;
};
/** The chat opened again by the next run of the app, over the copy kept of its file. */
function again(before: ChatStore, copy = FILE): ChatStore {
  const store = new ChatStore();
  store.takeUp(kept(before), copy, false);
  return store;
}
/** The server's answer to a read of the file asked for now. */
function reads(store: ChatStore, entries: readonly SessionEntry[]): void {
  if (store.windowAsked()()) store.setWindow(entries, false, true);
}

describe("a chat opened again", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T + 60_000);
  });
  afterEach(() => vi.useRealTimers());

  test("with a message the server has: it is there at once, with the chat working, and once when the file has it", () => {
    const before = open();
    before.sendStarted("And now?", [PICTURE], { taken: true });
    const store = again(before);
    expect(shown(store)).toEqual(["hello", "Hi.", "And now?"]);
    expect(JSON.stringify(store.getSnapshot().entries.at(-1))).toContain(PICTURE.data);
    expect(rowsOf(store).at(-1)).toBe("working");
    // omp's own copy has another id and another time, a little before this device's.
    const asked = entry("u1", user("And now?", T + 59_000, [PICTURE]));
    reads(store, [...FILE, asked]);
    expect(shown(store)).toEqual(["hello", "Hi.", "And now?"]);
    reads(store, [...FILE, asked, entry("a1", reply("Now.", T + 61_000))]);
    expect(shown(store)).toEqual(["hello", "Hi.", "And now?", "Now."]);
  });

  test("with no subagents: it is known to have none, and is not said to be read; one never shown here is not known", () => {
    const { left } = open();
    expect(left).toBeNull();
    const store = new ChatStore();
    expect(store.getSnapshot().agentsKnown).toBe(false);
    store.takeUp(left, FILE, false);
    expect(shown(store)).toEqual(["hello", "Hi."]);
    expect(store.getSnapshot()).toMatchObject({ agentsKnown: true, agentsUnread: null });
  });

  test.each([true, false])(
    "with one whose reply is longer than the chat's newest part: it does not stand under that (still written: %s)",
    (goesOn) => {
      const before = open();
      before.sendStarted("And now?", [], { taken: true });
      vi.setSystemTime(T + 60 * 60_000);
      const store = again(before);
      const newest = [
        entry("a8", reply("Step", T + 20 * 60_000, "toolUse")),
        entry("a9", reply("Last", T + 30 * 60_000, goesOn ? "toolUse" : "stop")),
      ];
      if (store.windowAsked()()) store.setWindow(newest, true, true);
      store.setPhase("live");
      store.setState(state(goesOn), store.activityMark);
      expect(shown(store)).toEqual(["Step", "Last"]);
      expect(store.getSnapshot().working).toBe(goesOn);
      // One sent just now stays, though the file is not as far.
      store.sendStarted("Thanks", [], { taken: true });
      store.setState(state(true), store.activityMark);
      expect(shown(store)).toEqual(["Step", "Last", "Thanks"]);
    },
  );

  test("with one the server does not have: it is not among what is shown again, as it is sent again", () => {
    const before = open();
    before.sendStarted("And now?", []);
    expect(before.left).toBeNull();
  });

  test("with nothing beyond its file, or a `!` command's output only: nothing is kept", () => {
    const before = open();
    before.apply({
      kind: "shell",
      status: "ended",
      method: "bash",
      input: "ls",
      startedAt: T + 2,
      result: { output: "a", exitCode: 0, cancelled: false, truncated: false },
    } as unknown as ChatSessionEvent);
    expect(before.getSnapshot().entries).toHaveLength(3);
    expect(before.left).toBeNull();
  });

  test("the same words sent again on purpose stand twice, however the first ones are shown", () => {
    const first = user("go on", T + 50_000);
    const file = [...FILE, entry("u1", first), entry("a1", reply("One.", T + 51_000))];
    const second = entry("u2", user("go on", T + 60_000));
    // The first ones from the file.
    const one = open(file);
    one.sendStarted("go on", [], { taken: true });
    // By events alone, the file not read since.
    const two = open();
    two.apply(ended(first));
    two.apply(ended(reply("One.", T + 51_000)));
    two.sendStarted("go on", [], { taken: true });
    for (const store of [again(one, file), again(two)]) {
      expect(shown(store)).toEqual(["hello", "Hi.", "go on", "One.", "go on"]);
      // Its turn has not begun: the file has the first ones only.
      reads(store, file);
      expect(shown(store)).toEqual(["hello", "Hi.", "go on", "One.", "go on"]);
      // The server tells the turns from before once more.
      store.apply(ended(first), true);
      store.apply(event({ type: "agent_end" }), true);
      vi.runAllTimers();
      expect(shown(store)).toEqual(["hello", "Hi.", "go on", "One.", "go on"]);
      store.apply(ended((second as { message: object }).message), true);
      vi.runAllTimers();
      expect(shown(store)).toEqual(["hello", "Hi.", "go on", "One.", "go on"]);
      reads(store, [...file, second]);
      expect(shown(store)).toEqual(["hello", "Hi.", "go on", "One.", "go on"]);
    }
  });

  describe("with a reply under way", () => {
    const asked = user("And now?", T + 50_000);
    const step = {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [],
      timestamp: T + 51_500,
    };
    const writing = (): ChatStore => {
      const store = open();
      store.apply(event({ type: "agent_start" }));
      store.apply(ended(asked));
      store.apply(started(reply("", T + 51_000)));
      store.apply(delta("Now it is "));
      store.apply(delta("late"));
      return store;
    };
    const SO_FAR = ["hello", "Hi.", "And now?", "Now it is late"];

    test("it is there as far as it was written, does not look finished, and only grows", () => {
      const store = again(writing());
      expect(shown(store)).toEqual(SO_FAR);
      expect(rowsOf(store).at(-1)).toBe("working");
      // Each step the server tells it from its start is drawn: none may show less than there was.
      const drawn: number[] = [];
      store.subscribe(() => drawn.push(shown(store).at(-1)?.length ?? 0));
      reads(store, [...FILE, entry("u1", asked)]);
      for (const said of [started(reply("", T + 51_000)), delta("Now it "), delta("is late")]) {
        store.apply(said, true);
        vi.runAllTimers();
      }
      store.setState(state(true), store.activityMark);
      store.setPhase("live");
      expect(shown(store)).toEqual(SO_FAR);
      expect(rowsOf(store).at(-1)).toBe(`m:assistant:${T + 51_000}`);
      store.apply(delta(", go to bed."));
      vi.runAllTimers();
      expect(shown(store)).toEqual([...SO_FAR.slice(0, -1), "Now it is late, go to bed."]);
      expect(drawn).toEqual([...drawn].sort((a, b) => a - b));
      expect(drawn[0]).toBe(SO_FAR.at(-1)?.length);
    });

    test("one that ended meanwhile is simply there, in the same row", () => {
      const store = again(writing());
      const before = rowsOf(store);
      const whole = entry("a1", reply("Now it is late, go to bed.", T + 51_000));
      reads(store, [...FILE, entry("u1", asked), whole]);
      store.setState(state(false), store.activityMark);
      store.setPhase("live");
      expect(shown(store)).toEqual([...SO_FAR.slice(0, -1), "Now it is late, go to bed."]);
      expect([...rowsOf(store), "working"]).toEqual(before);
      expect(store.getSnapshot().working).toBe(false);
    });

    test("one whose end is in the copy by now does not say that it works", () => {
      const over = [
        ...FILE,
        entry("u1", asked),
        entry("a1", reply("Now it is late, go to bed.", T + 51_000)),
      ];
      const store = again(writing(), over);
      expect(shown(store)).toEqual([...SO_FAR.slice(0, -1), "Now it is late, go to bed."]);
      expect(store.getSnapshot().working).toBe(false);
      // The copy got as far as one of its steps: it goes on.
      const calls = entry("a1", reply("Now it is late", T + 51_000, "toolUse"));
      const going = again(writing(), [...FILE, entry("u1", asked), calls, entry("t1", step)]);
      expect(going.getSnapshot().working).toBe(true);
    });

    test("the chat gone on with since, and its file without the reply: it stays under what it answered, if that is there", () => {
      const next = entry("a2", reply("Fine.", T + 53_000));
      const on = [entry("u2", user("Never mind", T + 52_000)), next];
      const reopened = (...now: SessionEntry[]) => {
        const store = again(writing());
        reads(store, [...FILE, ...now]);
        return shown(store).slice(2);
      };
      expect(reopened(entry("u1", asked), ...on)).toEqual([
        "And now?",
        "Now it is late",
        "Never mind",
        "Fine.",
      ]);
      // omp tried again, or the chat went back to before the message on another device.
      expect(reopened(entry("u1", asked), next)).toEqual(["And now?", "Fine."]);
      expect(reopened(...on)).toEqual(["Never mind", "Fine."]);
    });

    test("steps that came by events are there once, and stay bounded in size with the person's words among them", () => {
      const before = writing();
      const long = "x".repeat(90_000);
      for (let n = 0; n < 4; n += 1) before.apply(ended(reply(`${n}${long}`, T + 52_000 + n)));
      const { rows } = kept(before);
      expect(JSON.stringify(rows).length).toBeLessThan(140_000);
      expect(rows.map((row) => text((row as { message: unknown }).message).slice(0, 8))).toEqual([
        "And now?",
        "3xxxxxxx",
      ]);
    });

    test("the app ended once more before the server answered: the same is left again", () => {
      const before = writing();
      before.sendStarted("Quick", [], { taken: true });
      before.setState(state(true, ["for later"]), before.activityMark);
      const first = kept(before);
      const between = new ChatStore();
      between.takeUp(first, FILE, false);
      vi.advanceTimersByTime(3_600_000);
      const second = kept(between);
      expect(second).toEqual(first);
      expect(second.queue).toHaveLength(1);
      expect(second.pending?.text).toBe("Quick");
    });
  });

  describe("with a message that waited for the reply's end", () => {
    const waiting = (...texts: string[]): ChatStore => {
      const store = open();
      store.apply(event({ type: "agent_start" }));
      store.apply(
        event({
          type: "queue_update",
          steering: [],
          followUp: texts,
          liveSteered: 0,
          images: { steering: [], followUp: texts.map(() => [PICTURE]) },
        }),
      );
      return store;
    };

    test("it waits there again, and stands once whichever comes first, the file or omp's queue", () => {
      const file = again(waiting("for later"));
      expect(shown(file)).toEqual(["hello", "Hi.", "waits: for later"]);
      expect(file.getSnapshot().going[0]?.images).toEqual([PICTURE]);
      // Its turn came meanwhile.
      reads(file, [...FILE, entry("u1", user("for later", T + 62_000, [PICTURE]))]);
      expect(shown(file)).toEqual(["hello", "Hi.", "for later"]);

      const queue = again(waiting("for later"));
      queue.setState(state(true, ["for later"]), queue.activityMark);
      expect(shown(queue)).toEqual(["hello", "Hi.", "waits: for later"]);
    });

    test("one taken back on another device is gone with omp's word of its queue", () => {
      const store = again(waiting("for later", "and this"));
      store.apply(event({ type: "queue_update", steering: [], followUp: [], liveSteered: 0 }));
      store.setPhase("live");
      expect(shown(store)).toEqual(["hello", "Hi."]);
    });

    test("whose turn came meanwhile: it stands there until the file is read, though omp's queue is without it", () => {
      const store = again(waiting("for later"));
      store.setState(state(true), store.activityMark);
      expect(shown(store)).toEqual(["hello", "Hi.", "waits: for later"]);
      reads(store, [...FILE, entry("u1", user("for later", T + 62_000))]);
      store.setPhase("live");
      expect(shown(store)).toEqual(["hello", "Hi.", "for later"]);
    });

    test("sent again by this run, as nobody knew that it had arrived: it goes once the file has it", () => {
      const store = open();
      const sent = { sendId: "s1", text: "for later", images: [], queue: "steering" } as const;
      store.addGoing({ ...sent, sentAt: T + 60_000 });
      store.addGoing({ ...sent, sendId: "s2" });
      reads(store, [...FILE, entry("u1", user("for later", T + 62_000))]);
      expect(store.getSnapshot().going.map(({ sendId }) => sendId)).toEqual(["s2"]);
    });

    test("sent again by this run while it waits there already: it is not shown a second time", () => {
      const store = again(waiting("for later"));
      expect(store.showsSaid("for later", T + 60_000)).toBe(true);
      const heard = { type: "queue_update", steering: [], followUp: ["for later"], liveSteered: 0 };
      store.apply(event(heard));
      store.setPhase("live");
      expect(store.showsSaid("for later", T + 60_000)).toBe(true);
      expect(store.showsSaid("something else", T + 60_000)).toBe(false);
      // A command stands in the chat in omp's words.
      expect(store.hasSent("something else", T)).toBe(false);
      expect(store.hasSent("/review", T)).toBe(true);
      expect(store.hasSent("/review", T + 3_600_000)).toBe(false);
    });

    test("of the same words twice, one goes into the chat and one still waits", () => {
      const store = again(waiting("go on", "go on"));
      const first = entry("u1", user("go on", T + 62_000));
      reads(store, [...FILE, first]);
      expect(shown(store)).toEqual(["hello", "Hi.", "go on", "waits: go on"]);
      reads(store, [...FILE, first, entry("a1", reply("Yes.", T + 63_000))]);
      expect(shown(store)).toEqual(["hello", "Hi.", "go on", "Yes.", "waits: go on"]);
    });

    test("in a paused chat, before omp told of it", () => {
      const store = open();
      store.setState(
        { queuedMessages: { steering: [], followUp: [] }, pausedAt: T } as never,
        store.activityMark,
      );
      store.holdMessage("for later");
      expect(shown(again(store))).toEqual(["hello", "Hi.", "waits: for later"]);
    });

    test("one the server took before omp told of its queue is kept; one on its way is not", () => {
      const store = open();
      store.apply(event({ type: "agent_start" }));
      store.addGoing({ sendId: "s1", text: "taken", images: [], queue: "steering" });
      store.addGoing({ sendId: "s2", text: "on its way", images: [], queue: "steering" });
      store.goingAnswered("s1");
      expect(kept(store).queue.map((each) => each.text)).toEqual(["taken"]);
    });
  });

  test("a reply being written stays while the server tells again the ones before it", () => {
    const before = open();
    before.apply(event({ type: "agent_start" }));
    before.apply(started(reply("", T + 50_000)));
    before.apply(delta("Half of"));
    vi.runAllTimers();
    const store = again(before);
    store.apply(started(reply("", T + 40_000)), true);
    vi.runAllTimers();
    expect(shown(store)).toEqual(["hello", "Hi.", "Half of"]);
  });

  describe("what the chat does not have any more", () => {
    const left = (): ChatStore => {
      const before = open();
      before.apply(event({ type: "agent_start" }));
      before.apply(ended(user("Edited away", T + 50_000)));
      before.sendStarted("Stopped before it began", [], { taken: true });
      return again(before);
    };

    test("goes with the first read of the file asked for with the chat at rest, not before", () => {
      const store = left();
      const all = ["hello", "Hi.", "Edited away", "Stopped before it began"];
      // Asked for as the chat was opened: omp may write what was sent a moment later.
      const early = store.windowAsked();
      // Nor does the chat's state before all that the server tells again is through.
      store.setState(state(false), store.activityMark);
      expect(store.getSnapshot().working).toBe(true);
      store.setPhase("live");
      store.setState(state(false), store.activityMark);
      expect(store.getSnapshot().working).toBe(false);
      expect(early()).toBe(true);
      store.setWindow(FILE, false, true);
      expect(shown(store)).toEqual(all);
      reads(store, FILE);
      expect(shown(store)).toEqual(["hello", "Hi."]);
      expect(store.left).toBeNull();
    });

    test("goes with another branch, and with a chat compacted since", () => {
      const branch = left();
      branch.setWindow(FILE.slice(0, 1), false);
      expect(shown(branch)).toEqual(["hello"]);

      const compacted = left();
      compacted.setPhase("live");
      compacted.setState(state(false), compacted.activityMark);
      reads(compacted, [entry("u9", user("Days later", T + 9_000_000))]);
      expect(shown(compacted)).toEqual(["Days later"]);
    });
  });

  describe("with the results of all messages told again at the open", () => {
    const result = (status: string, error?: string, agentInvoked = true) =>
      event({
        type: "prompt_result",
        requestId: "r1",
        agentInvoked,
        status,
        ...(error === undefined ? {} : { error: { message: error, retryable: false } }),
        sessionSettled: true,
      });
    /** A stopped reply, told from its start. */
    const stoppedReply = [
      event({ type: "agent_start" }),
      ended(user("hello", T)),
      event({ type: "agent_end", messages: [] }),
      result("aborted"),
    ];
    /** The chat's box, which takes back what did not go. */
    const boxOf = (store: ChatStore): string[] => {
      const back: string[] = [];
      store.onSendDropped((sent) => back.push(sent.text));
      return back;
    };
    /** The state read once the chat is live, and then the file. */
    const rests = (store: ChatStore, entries: readonly SessionEntry[]): void => {
      store.setPhase("live");
      store.setState(state(false), store.activityMark);
      reads(store, entries);
    };
    const toldAgain = (store: ChatStore, events: readonly ChatSessionEvent[]): void => {
      for (const each of events) store.apply(each, true);
      // They are drawn together, at the next frame.
      vi.advanceTimersByTime(100);
    };
    const all = ["hello", "Hi.", "And now?"];

    const left = (text = "And now?"): ChatStore => {
      const before = open();
      before.sendStarted(text, [], { taken: true });
      return again(before);
    };
    const sentAgain = (): ChatStore => {
      const store = open();
      store.sendStarted("And now?", [], { at: T + 50_000 });
      return store;
    };

    for (const [how, make] of [
      ["left there", left],
      ["sent again", sentAgain],
    ] as const) {
      test(`an earlier one's leaves the message ${how} where it is, and its copy takes its place`, () => {
        const store = make();
        const back = boxOf(store);
        toldAgain(store, stoppedReply);
        store.sentTaken();
        expect(shown(store)).toEqual(all);
        expect(store.getSnapshot().working).toBe(true);
        // A read asked for before the chat's state is known says nothing of a turn that is to come.
        reads(store, FILE);
        expect(shown(store)).toEqual(all);
        rests(store, [
          ...FILE,
          entry("u1", user("And now?", T + 60_000)),
          entry("a1", reply("Now.", T + 61_000)),
        ]);
        expect(shown(store)).toEqual([...all, "Now."]);
        expect(back).toEqual([]);
        expect(store.getSnapshot().notices).toEqual([]);
      });

      test(`its own gives the message ${how} back to the box once, with why`, () => {
        const store = make();
        const back = boxOf(store);
        const over = vi.fn();
        store.onSentOver = over;
        toldAgain(store, [...stoppedReply, result("error", "The provider refused it.")]);
        store.sentTaken();
        expect(back).toEqual([]);
        rests(store, FILE);
        reads(store, FILE);
        expect(shown(store)).toEqual(["hello", "Hi."]);
        expect(back).toEqual(["And now?"]);
        expect(store.getSnapshot().notices.map(({ text: said }) => said)).toEqual([
          "Could not send the message. The provider refused it.",
        ]);
        expect(over).toHaveBeenCalledTimes(1);
        expect(store.left).toBeNull();
      });
    }

    test("a command whose reply failed is not given back, as it ran; one that could not begin is", () => {
      for (const ran of [true, false]) {
        const store = left("/retry");
        const back = boxOf(store);
        toldAgain(store, [...stoppedReply, result("error", "The provider refused it.", ran)]);
        store.sentTaken();
        rests(store, FILE);
        expect(shown(store)).toEqual(["hello", "Hi."]);
        expect(back).toEqual(ran ? [] : ["/retry"]);
        expect(store.getSnapshot().notices).toHaveLength(ran ? 0 : 1);
      }
    });

    test("Retry goes back to the box as the server ended before its turn, not once that had begun", () => {
      for (const began of [true, false]) {
        const store = open();
        const back = boxOf(store);
        store.setPhase("live");
        store.sendStarted("/retry", [], { taken: true });
        if (began) store.apply({ kind: "event", event: { type: "agent_start" } } as never);
        vi.advanceTimersByTime(1_000);
        // The next server knows nothing of it.
        store.newsLost();
        rests(store, FILE);
        expect(shown(store)).toEqual(["hello", "Hi."]);
        expect(back).toEqual(began ? [] : ["/retry"]);
      }
    });

    test("one that went through without a turn, as a command does, is not given back", () => {
      for (const [store, stands] of [
        [left(), ["hello", "Hi."]],
        [sentAgain(), all],
      ] as const) {
        const back = boxOf(store);
        toldAgain(store, [...stoppedReply, result("completed")]);
        store.sentTaken();
        rests(store, FILE);
        expect(shown(store)).toEqual(stands);
        expect(back).toEqual([]);
      }
    });

    test("one left there as the chat had come to rest waits for the state of now, too", () => {
      const before = open();
      before.setPhase("live");
      before.sendStarted("And now?", [], { taken: true });
      before.setState(state(false), before.activityMark);
      const store = again(before);
      const back = boxOf(store);
      reads(store, FILE);
      toldAgain(store, [result("aborted")]);
      rests(store, FILE);
      expect(back).toEqual(["And now?"]);
    });

    test("a message still on its way is not given back, whatever was told", () => {
      const store = sentAgain();
      const back = boxOf(store);
      toldAgain(store, stoppedReply);
      rests(store, FILE);
      expect(shown(store)).toEqual(all);
      expect(back).toEqual([]);
    });

    test("one that may be further up than the window reaches, or that omp holds, is not given back", () => {
      const further = sentAgain();
      const waits = sentAgain();
      const back = [further, waits].map(boxOf);
      for (const store of [further, waits]) {
        toldAgain(store, stoppedReply);
        store.sentTaken();
        store.setPhase("live");
      }
      further.setState(state(false), further.activityMark);
      if (further.windowAsked()())
        further.setWindow([entry("a9", reply("The end.", T + 90_000))], true, true);
      waits.setState(state(false, ["And now?"]), waits.activityMark);
      reads(waits, FILE);
      expect(back).toEqual([[], []]);
    });

    test("a process that ended before it leaves the message where it is", () => {
      const store = left();
      toldAgain(store, [{ kind: "process", status: "exited" } as unknown as ChatSessionEvent]);
      expect(shown(store)).toEqual(all);
      expect(store.getSnapshot().working).toBe(true);
    });

    test("one that comes live is heard of, so that what is kept of the chat does not have the message", () => {
      const store = left();
      const back = boxOf(store);
      let kept: ChatLeft | null | undefined;
      store.onSentOver = () => {
        kept = store.left;
      };
      store.apply(result("aborted"));
      expect(back).toEqual(["And now?"]);
      expect(kept).toBeNull();
    });
  });

  test("plan mode stands from the first frame, and goes once the server says that it is off", () => {
    const store = new ChatStore();
    store.setWindow([entry("e1", user("first", T))], false);
    store.setPlanMode({ enabled: false, available: true });
    expect(store.left).toBeNull();
    store.setPlanMode({ enabled: true, available: true, planFilePath: "local://PLAN.md" });
    const next = new ChatStore();
    next.takeUp(store.left as ChatLeft, [entry("e1", user("first", T))], false);
    expect(next.getSnapshot().planMode?.enabled).toBe(true);
    expect(next.getSnapshot().working).toBe(false);
    next.setPlanMode({ enabled: false, available: true });
    expect(next.left).toBeNull();
  });

  test("its subagents stand from the first frame as they were listed, the newest and how many more, until the server lists them", () => {
    const store = new ChatStore();
    store.setWindow([entry("e1", user("first", T))], false);
    const agent = (at: number, status: "running" | "completed"): KnownAgent => ({
      id: `Helper${at}`,
      index: 0,
      agent: "task",
      agentSource: "bundled",
      status,
      lastUpdate: T + at * 60_000,
      task: "long ".repeat(10_000),
    });
    store.setAgents(
      Array.from({ length: 30 }, (_, at) => agent(at, at === 3 ? "running" : "completed")),
      5,
    );
    const left = store.left as ChatLeft;
    expect(JSON.stringify(left).length).toBeLessThan(10_000);
    const next = new ChatStore();
    next.takeUp(left, [entry("e1", user("first", T))], false);
    const { agents, agentsUnread } = next.getSnapshot();
    expect(agents.map(({ id }) => id)).toEqual(
      store
        .getSnapshot()
        .agents.slice(0, 20)
        .map(({ id }) => id),
    );
    expect(agents[0]?.status).toBe("running");
    expect(agents.length + (agentsUnread ?? 0)).toBe(35);
    next.setAgents([], 0);
    expect(next.left).toBeNull();
  });
});

describe("a line that comes back", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
  });
  afterEach(() => vi.useRealTimers());

  /** A chat at work on `first`, whose line went down. */
  const cut = (...told: ChatSessionEvent[]): ChatStore => {
    const store = new ChatStore();
    store.setWindow([entry("e1", user("first", T))], false, true);
    store.setPhase("live");
    store.apply(event({ type: "agent_start" }));
    for (const each of told) store.apply(each);
    store.setLine(false);
    return store;
  };
  const queue = (...steering: string[]) =>
    event({ type: "queue_update", steering, followUp: [], liveSteered: 0 });
  const tool = (id: string) =>
    event({ type: "tool_execution_start", toolCallId: id, toolName: "bash", args: {} });
  const now = (store: ChatStore) => {
    vi.advanceTimersByTime(50);
    return store.getSnapshot();
  };

  test("shows as running what omp has at work now, not what ended meanwhile", () => {
    const store = cut(tool("t1"), tool("t2"));
    const tools = () => [...now(store).activeTools.keys()];
    const live = (...events: ChatSessionEvent[]) =>
      store.worksOn(events.map((each) => (each as unknown as { event: never }).event));
    live(tool("t2"), tool("t3"));
    expect(tools()).toEqual(["t2", "t3"]);
    // What ended while the answer was on its way was told ahead of it.
    store.apply(ended({ role: "toolResult", toolCallId: "t3", content: [], timestamp: T + 2 }));
    store.apply(ended(reply("Done.", T + 3)));
    store.apply(event({ type: "agent_end", messages: [] }));
    live(tool("t3"), started(reply("Do", T + 3)));
    expect(tools()).toEqual([]);
    expect(now(store).working).toBe(false);
  });

  test("a chat that omp works in goes on so when a message sent meanwhile was refused for it", () => {
    const store = new ChatStore();
    store.setWindow([entry("e1", user("first", T))], false, true);
    store.setPhase("live");
    store.sendStarted("and this", []);
    store.worksOn([(tool("t1") as unknown as { event: never }).event]);
    store.takeBackSent();
    expect(now(store).working).toBe(true);
    expect([...now(store).activeTools.keys()]).toEqual(["t1"]);
  });

  test("with news lost, no `!` command and no wait before another try is left standing", () => {
    const store = cut(
      { kind: "shell", method: "bash", input: "ls", status: "running", startedAt: T } as never,
      event({ type: "auto_retry_start", attempt: 1, maxAttempts: 2, delayMs: 2 }),
    );
    expect(now(store).shell).not.toBeNull();
    expect(now(store).activity?.label).toContain("Retrying");
    store.newsLost();
    expect(now(store).shell).toBeNull();
    expect(now(store).activity?.label).not.toContain("Retrying");
  });

  test("a reply whose end was missed stays as the next one begins, until the file is read", () => {
    const store = cut(started(reply("", T + 1)), delta("One."));
    store.apply(started(reply("Two", T + 2)));
    now(store);
    expect(shown(store)).toEqual(["first", "One.", "Two"]);
    const file = [
      entry("e1", user("first", T)),
      entry("e2", reply("One. And more.", T + 1)),
      entry("e3", user("second", T + 1)),
    ];
    store.setWindow(file, false, true);
    expect(shown(store)).toEqual(["first", "One. And more.", "second", "Two"]);
  });

  test("a reply told again from its start does not lose words", () => {
    const store = cut(started(reply("", T + 1)), delta("One two three."));
    store.apply(started(reply("One", T + 1)));
    now(store);
    expect(shown(store)).toEqual(["first", "One two three."]);
    store.apply(delta(" two three. Four."));
    now(store);
    expect(shown(store)).toEqual(["first", "One two three. Four."]);
  });

  test("omp ends by itself: its subagents ended with it", () => {
    const store = new ChatStore();
    store.setWindow([entry("e1", user("first", T))], false, true);
    store.setPhase("live");
    const agent = { index: 0, agent: "task", agentSource: "bundled", lastUpdate: T, task: "look" };
    store.setAgents([
      { ...agent, id: "Helper1", status: "running" },
      { ...agent, id: "Helper2", status: "completed" },
    ] as KnownAgent[]);
    store.apply({ kind: "process", status: "exited" } as never);
    expect(
      store
        .getSnapshot()
        .agents.map(({ id, status }) => `${id} ${status}`)
        .toSorted(),
    ).toEqual(["Helper1 aborted", "Helper2 completed"]);
  });

  test("omp ends by itself as a message is on its way: it stays, as the server starts omp again for it", () => {
    const store = new ChatStore();
    store.setWindow([entry("e1", user("first", T))], false, true);
    store.setPhase("live");
    store.sendStarted("second", []);
    store.apply({ kind: "process", status: "exited" } as never);
    now(store);
    expect(shown(store)).toEqual(["first", "second"]);
    expect(store.getSnapshot().working).toBe(true);
    // So does one that omp had taken and not begun: the server gives it to the next omp.
    store.sentTaken();
    store.apply({ kind: "process", status: "exited" } as never);
    expect(shown(store)).toEqual(["first", "second"]);
  });

  describe("omp ends by itself in the middle of a reply", () => {
    const word = user('<app-notice source="restart">\nomp ended.\n</app-notice>', T + 9_000);
    const exits = { kind: "process", status: "exited" } as never;
    const FILED = [entry("e1", user("first", T)), entry("e2", user("second", T + 1_000))];
    /** The chat as omp wrote half a reply to the second message. */
    const writing = (): ChatStore => {
      const store = new ChatStore();
      store.setWindow(FILED, false, true);
      store.setPhase("live");
      store.apply(event({ type: "agent_start" }));
      store.apply(started(reply("", T + 2_000)));
      store.apply(delta("Half a"));
      now(store);
      return store;
    };
    const at = (store: ChatStore) =>
      shown(store).map((said) => (said.startsWith("<app-notice") ? "the app's word" : said));

    test("the half reply stays where it was, also once the file is read, which does not have it", () => {
      const store = writing();
      store.apply(exits);
      expect(shown(store)).toEqual(["first", "second", "Half a"]);
      expect(store.getSnapshot().stream).toBeNull();
      store.apply(event({ type: "agent_start" }));
      store.apply(ended(word));
      const file = [...FILED, entry("e3", word)];
      reads(store, file);
      expect(at(store)).toEqual(["first", "second", "Half a", "the app's word"]);
      // The next reply, and a read of the file asked for with the chat at rest.
      store.apply(ended(reply("I go on.", T + 10_000)));
      store.apply(event({ type: "agent_end", isTerminal: true }));
      reads(store, [...file, entry("e4", reply("I go on.", T + 10_000))]);
      expect(at(store)).toEqual(["first", "second", "Half a", "the app's word", "I go on."]);
    });

    test("one that the file does have, as omp could still write it, stands once", () => {
      const store = writing();
      store.apply(exits);
      reads(store, [...FILED, entry("e3", reply("Half a", T + 2_000, "aborted"))]);
      expect(shown(store)).toEqual(["first", "second", "Half a"]);
    });

    test("seen by an earlier run of the app: it is no reply under way once the next omp is there", () => {
      const store = new ChatStore();
      store.takeUp(kept(writing()), FILED, false);
      expect(store.getSnapshot().stream).not.toBeNull();
      store.apply(exits, true);
      store.apply(
        { kind: "process", status: "ready", startedAt: T + 8_000 } as unknown as ChatSessionEvent,
        true,
      );
      expect(now(store).stream).toBeNull();
      expect(shown(store)).toEqual(["first", "second", "Half a"]);
    });

    test("the server ended with it: it is no reply under way once the chat is at rest, or goes on", () => {
      const file = [...FILED, entry("e3", word)];
      for (const [works, entries] of [
        [false, FILED],
        [true, file],
      ] as const) {
        for (const store of [writing(), again(writing(), FILED)]) {
          store.setState(state(works), store.activityMark);
          reads(store, entries);
          expect(now(store).stream).toBeNull();
          expect(shown(store).slice(0, 3)).toEqual(["first", "second", "Half a"]);
        }
      }
    });

    test("one whose end was not heard goes above the word that omp was started anew, or the next reply", () => {
      for (const [says, next] of [
        ["the app's word", word],
        ["I go on.", reply("I go on.", T + 10_000)],
      ] as const) {
        const store = writing();
        store.apply(ended(next));
        expect(at(store)).toEqual(["first", "second", "Half a", says]);
        expect(store.getSnapshot().stream).toBeNull();
      }
    });

    test("it is there when the chat is opened again within the hour, once and in its place", () => {
      const store = writing();
      store.apply(exits);
      const file = [...FILED, entry("e3", word)];
      reads(store, file);
      const next = again(store, file);
      expect(at(next)).toEqual(["first", "second", "Half a", "the app's word"]);
      reads(next, file);
      expect(at(next)).toEqual(["first", "second", "Half a", "the app's word"]);
      vi.advanceTimersByTime(61 * 60_000);
      expect(next.left).toBeNull();
    });

    test("a message sent meanwhile stays as the app's word comes before it", () => {
      const store = writing();
      store.apply(exits);
      store.sendStarted("third", [], { taken: true });
      store.apply(ended(word));
      expect(at(store)).toContain("third");
    });

    test("a command it had taken goes back to the box, as nothing runs one twice", () => {
      const store = writing();
      store.apply(event({ type: "agent_end", isTerminal: true }));
      const back: string[] = [];
      store.onSendDropped((sent) => back.push(sent.text));
      store.sendStarted("/review", [], { taken: true });
      store.apply(exits);
      expect(back).toEqual(["/review"]);
      expect(store.getSnapshot().working).toBe(false);
    });

    test("one that waited and is taken back then is in the box alone", () => {
      const store = writing();
      store.apply(queue("third", "fourth"));
      store.apply(exits);
      store.apply(queue("fourth"));
      store.tookBack("third");
      expect(shown(store).slice(-2)).toEqual(["Half a", "waits: fourth"]);
    });

    test("one that waited stays above the box while the next omp prepares the turn it begins", () => {
      const store = writing();
      store.apply(queue("third"));
      store.apply(exits);
      store.apply(queue());
      expect(shown(store).at(-1)).toBe("waits: third");
      vi.advanceTimersByTime(5_000);
      expect(shown(store).at(-1)).toBe("waits: third");
      store.apply(event({ type: "agent_start" }));
      store.apply(ended(user("third", T + 12_000)));
      expect(shown(store)).toEqual(["first", "second", "Half a", "third"]);
    });

    test("one that waited in a paused chat goes with the queue: another device took it back", () => {
      const store = writing();
      store.apply(queue("third"));
      store.apply(exits);
      store.apply(event({ type: "pause_changed", pausedAt: T + 11_000 }));
      expect(shown(store).at(-1)).toBe("waits: third");
      store.apply(queue());
      expect(shown(store)).toEqual(["first", "second", "Half a"]);
    });
  });

  test("a message that waited stands once, whichever says first that it was taken", () => {
    const file = [
      entry("e1", user("first", T)),
      entry("e2", user("second", T + 1)),
      entry("e3", reply("Stopped", T + 2)),
    ];
    // The file, while a row after it had come already.
    let store = cut(queue("second", "third"));
    store.apply(ended(reply("Stopped", T + 2)));
    store.setWindow(file, false, true);
    expect(shown(store)).toEqual(["first", "second", "Stopped", "waits: third"]);

    // The state, or omp's word of its queue: it waits on until the file is read.
    for (const says of [
      (chat: ChatStore) =>
        chat.setState(
          { queuedMessages: { steering: ["third"], followUp: [] }, isStreaming: true } as never,
          chat.activityMark,
        ),
      (chat: ChatStore) => chat.apply(queue("third")),
    ]) {
      store = cut(queue("second", "third"));
      says(store);
      now(store);
      expect(shown(store)).toEqual(["first", "waits: third", "waits: second"]);
      store.setWindow(file, false, true);
      expect(shown(store)).toEqual(["first", "second", "Stopped", "waits: third"]);
    }

    // One taken back on another device: the file never has it.
    store = cut(queue("second"));
    store.apply(queue());
    vi.advanceTimersByTime(5_000);
    expect(shown(store)).toEqual(["first"]);
  });

  test("a command that omp put into words of its own while the line was down stands there in those alone", () => {
    const store = cut();
    store.apply(event({ type: "agent_end", messages: [] }));
    vi.setSystemTime(T + 1_000);
    store.sendStarted("/review the change", [], { taken: true });
    const file = [
      entry("e1", user("first", T)),
      entry("e2", user("Look at the change, line by line.", T + 1_100)),
    ];
    store.setWindow(file, false, true);
    expect(shown(store)).toEqual(["first", "Look at the change, line by line."]);
    store.addGoing({ sendId: "s1", text: "/test it", images: [], queue: "steering" });
    store.goingAnswered("s1");
    store.apply(ended(user("Run its tests.", T + 1_150)));
    now(store);
    expect(shown(store).slice(2)).toEqual(["Run its tests."]);
    // So does one that came ahead of the server's answer.
    store.addGoing({ sendId: "s2", text: "/ship it", images: [], queue: "steering" });
    store.apply(ended(user("Send it out.", T + 1_160)));
    store.goingAnswered("s2");
    now(store);
    expect(shown(store).slice(2)).toEqual(["Run its tests.", "Send it out."]);
    // Other words stay until their own copy is there.
    store.sendStarted("and this", [], { taken: true });
    store.setWindow([...file, entry("e3", user("from a phone", T + 1_200))], false, true);
    expect(shown(store).toSorted()).toContain("and this");
  });

  test("a message that nothing is heard of waits for the next word, without looking again and again", () => {
    const store = cut();
    store.addGoing({ sendId: "s1", text: "second", images: [], queue: "steering" });
    store.goingAnswered("s1");
    vi.advanceTimersByTime(10_000);
    expect(shown(store)).toEqual(["first", "waits: second"]);
    expect(vi.getTimerCount()).toBe(0);
    store.apply(event({ type: "session_settled" }));
    vi.advanceTimersByTime(5_000);
    expect(shown(store)).toEqual(["first"]);
  });

  test("a message sent into a reply that was over, closed before its own turn began, stands there when opened again", () => {
    const store = cut();
    store.addGoing({ sendId: "s1", text: "second", images: [], queue: "steering" });
    store.goingAnswered("s1");
    store.goingBegins("s1");
    const next = new ChatStore();
    next.takeUp(store.left, [entry("e1", user("first", T))], false);
    next.setPhase("live");
    next.apply(queue());
    now(next);
    expect(shown(next)).toEqual(["first", "second"]);
    next.apply(ended(user("second", T + 5)));
    now(next);
    expect(shown(next)).toEqual(["first", "second"]);
  });

  describe("left as its Stop was on the way", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(T + 60_000);
    });
    afterEach(() => vi.useRealTimers());

    const said = (at: number, words: string) => [
      entry(`u${at}`, user(words, T + 60_000 + at * 1_000)),
      entry(`a${at}`, reply(`Yes, ${words}.`, T + 60_500 + at * 1_000)),
    ];
    /** The chat with a message, stopped, and one sent right behind it, of which nothing more was heard; opened again. */
    const opens = (file: readonly SessionEntry[]) => {
      const before = open();
      before.setPhase("live");
      before.sendStarted("this", [], { taken: true });
      before.setStopping(true);
      before.addGoing({ sendId: "s1", text: "that", images: [], queue: "steering" });
      before.goingAnswered("s1");
      before.goingBegins("s1");
      const store = again(before);
      const back: string[] = [];
      store.onSendDropped((sent) => back.push(sent.text));
      reads(store, [...FILE, ...file]);
      store.setPhase("live");
      store.setState(state(false), store.activityMark);
      reads(store, [...FILE, ...file]);
      vi.advanceTimersByTime(5_000);
      return { back, shown: shown(store).filter((words) => /^(this|that)$/.test(words)) };
    };

    test.each([
      ["had no turn", [], ["this"]],
      ["had one", said(1, "this"), []],
    ])(
      "the next message's turn begins once the chat is open again, and it %s",
      (_, file, inBox) => {
        const before = open();
        before.setPhase("live");
        before.sendStarted("this", [], { taken: true });
        before.setStopping(true);
        const store = again(before);
        const back: string[] = [];
        store.onSendDropped((sent) => back.push(sent.text));
        reads(store, [...FILE, ...file]);
        store.setPhase("live");
        const next = user("and that", T + 62_000);
        store.apply({ kind: "event", event: { type: "agent_start" } } as never);
        store.apply({ kind: "event", event: { type: "message_end", message: next } } as never);
        expect(back).toEqual(inBox);
        expect(shown(store).filter((words) => words === "this")).toHaveLength(1 - inBox.length);
        expect(shown(store).at(-1)).toBe("and that");
      },
    );

    test("the answer to the message comes after the chat was closed, and the next one is at work: it is in the box", () => {
      const before = open();
      before.setPhase("live");
      before.sendStarted("this", [], { taken: true });
      for (const [sendId, words] of [
        ["s1", "that"],
        ["s2", "and that"],
      ] as const) {
        before.addGoing({ sendId, text: words, images: [], queue: "steering" });
        if (sendId === "s1") before.setStopping(true);
      }
      before.dispose();
      for (const sendId of ["s1", "s2"]) {
        before.goingAnswered(sendId);
        before.goingBegins(sendId);
        vi.advanceTimersByTime(10);
      }
      vi.advanceTimersByTime(20_000);
      const store = again(before);
      const back: string[] = [];
      store.onSendDropped((sent) => back.push(sent.text));
      reads(store, [...FILE, ...said(1, "this"), entry("u2", user("and that", T + 62_000))]);
      store.setPhase("live");
      store.setState(state(true), store.activityMark);
      expect(back).toEqual(["that"]);
      expect(shown(store).slice(-1)).toEqual(["and that"]);
    });

    test("what its Stop hands over once the chat is left is no longer kept with the chat", () => {
      const before = open();
      before.setPhase("live");
      before.sendStarted("this", [], { taken: true });
      before.addGoing({ sendId: "s1", text: "that", images: [], queue: "steering" });
      before.goingAnswered("s1");
      before.goingBegins("s1");
      // One that waits in a paused chat.
      before.holdMessage("and that");
      let left: ChatLeft | null = kept(before);
      expect(left.queue.map((waits) => waits.text)).toEqual(["that", "and that"]);
      before.onSentOver = () => {
        left = before.left;
      };
      expect(before.givenBack([{ text: "that" }, { text: "and that" }])).toHaveLength(2);
      expect(left?.queue).toEqual([]);
    });

    test.each([
      ["both had their turn", [...said(1, "this"), ...said(2, "that")], []],
      ["the first had none", said(2, "that"), ["this"]],
      ["the second had none", said(1, "this"), ["that"]],
    ])("%s: each is in the chat or in the box, once", (_, file, inBox) => {
      const { back, shown: stands } = opens(file);
      expect(back).toEqual(inBox);
      expect([...stands, ...back].sort()).toEqual(["that", "this"]);
    });
  });
});
