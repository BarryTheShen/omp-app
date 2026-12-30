import { describe, expect, test } from "bun:test";
import { chatSessionEventStream, ThreadId } from "@omp-app/contracts";
import { EventReplayHub, FILED_AFTER_MS, type ReplayPart } from "./replay";

describe("EventReplayHub.moveStream", () => {
  test("carries the history and the sequence to the new key, and leaves the old key empty", () => {
    const hub = new EventReplayHub();
    const before = chatSessionEventStream(ThreadId.parse("thread-before"));
    const after = chatSessionEventStream(ThreadId.parse("thread-after"));
    hub.publish(before, { n: 1 });
    hub.publish(before, { n: 2 });

    hub.moveStream(before, after);

    expect(hub.latestSeq(before)).toBe(0);
    expect(hub.latestSeq(after)).toBe(2);
    expect(hub.replay(after, 0)).toEqual({
      frames: [
        { type: "event", stream: after, seq: 1, payload: { n: 1 } },
        { type: "event", stream: after, seq: 2, payload: { n: 2 } },
      ],
    });
    expect(hub.publish(after, { n: 3 }).seq).toBe(3);
  });

  test("moving a key that has no history changes nothing", () => {
    const hub = new EventReplayHub();
    const empty = chatSessionEventStream(ThreadId.parse("thread-empty"));
    const next = chatSessionEventStream(ThreadId.parse("thread-next"));

    hub.moveStream(empty, next);

    expect(hub.latestSeq(next)).toBe(0);
    expect(hub.publish(next, { n: 1 }).seq).toBe(1);
  });
});

describe("EventReplayHub.letGo", () => {
  const stream = chatSessionEventStream(ThreadId.parse("thread-closed"));

  test("a closed chat's events go; one opening it again gets what came since, and one that was away reads it again", () => {
    const hub = new EventReplayHub(4);
    for (let n = 1; n <= 9; n += 1) hub.publish(stream, { n });
    expect("error" in hub.replay(stream, 0)).toBe(true);

    hub.letGo(stream);
    expect(hub.replay(stream, 0)).toEqual({ frames: [] });
    expect(hub.publish(stream, { n: 10 }).seq).toBe(10);
    const since = hub.replay(stream, 0);
    expect("frames" in since && since.frames.map((frame) => frame.seq)).toEqual([10]);
    expect("error" in hub.replay(stream, 7)).toBe(true);
    // More since than is kept: read again, as before.
    for (let n = 11; n <= 15; n += 1) hub.publish(stream, { n });
    expect("error" in hub.replay(stream, 0)).toBe(true);
  });

  test("a chat still followed keeps them", () => {
    const hub = new EventReplayHub();
    hub.publish(stream, { n: 1 });
    const stop = hub.subscribe(stream, () => undefined);
    hub.letGo(stream);
    const kept = hub.replay(stream, 0);
    expect("frames" in kept && kept.frames).toHaveLength(1);
    stop();
  });
});

describe("a replay leaves out the pieces of what it carries whole", () => {
  const stream = chatSessionEventStream(ThreadId.parse("thread-pieces"));
  const frame = (seq: number, from?: number) => ({
    type: "event" as const,
    stream,
    seq,
    ...(from === undefined ? {} : { from }),
    payload: { n: seq },
  });

  test("a message's updates go when its end is in the replay, and the frame after them says where they began", () => {
    const hub = new EventReplayHub();
    hub.publish(stream, { n: 1 }, { key: "msg-1" });
    hub.publish(stream, { n: 2 }, { key: "msg-1" });
    hub.publish(stream, { n: 3 }, { key: "msg-1", whole: true });
    hub.publish(stream, { n: 4 }, { key: "msg-2" });
    hub.publish(stream, { n: 5 });

    expect(hub.replay(stream, 0)).toEqual({ frames: [frame(3, 1), frame(4), frame(5)] });
    // From the middle of the message: the updates after the cursor go.
    expect(hub.replay(stream, 1)).toEqual({ frames: [frame(3, 2), frame(4), frame(5)] });
  });

  test("live frames, and a message still streaming in a replay, keep every update", () => {
    const hub = new EventReplayHub();
    const live: unknown[] = [];
    hub.subscribe(stream, (sent) => live.push(sent));
    hub.publish(stream, { n: 1 }, { key: "msg-1" });
    hub.publish(stream, { n: 2 }, { key: "msg-1", whole: true });
    hub.publish(stream, { n: 3 }, { key: "msg-2" });

    expect(live).toEqual([frame(1), frame(2), frame(3)]);
    expect(hub.replay(stream, 2)).toEqual({ frames: [frame(3)] });
  });

  test("a state comes only as its newest, and a piece after its whole (a job's report after its call ended) stays", () => {
    const hub = new EventReplayHub();
    const commands = { key: "available_commands", latest: true } as const;
    hub.publish(stream, { n: 1 }, commands);
    hub.publish(stream, { n: 2 }, { key: "tool:a", latest: true });
    hub.publish(stream, { n: 3 }, { key: "tool:a", whole: true });
    hub.publish(stream, { n: 4 }, { key: "tool:a", latest: true });
    hub.publish(stream, { n: 5 }, commands);
    hub.publish(stream, { n: 6 });

    expect(hub.replay(stream, 0)).toEqual({ frames: [frame(3, 1), frame(4), frame(5), frame(6)] });
  });

  /** A hub on the test's clock, and a chat's turn of three frames (a message, a tool with an update, the end). */
  const turnHub = () => {
    const clock = { now: 1_000 };
    const hub = new EventReplayHub(256, () => clock.now);
    const turn = (tool: string, message: string) => {
      hub.publish(
        stream,
        { n: hub.latestSeq(stream) + 1 },
        { key: message, whole: true, turn: "in" },
      );
      hub.publish(stream, { n: hub.latestSeq(stream) + 1 }, { key: `tool:${tool}`, latest: true });
      hub.publish(
        stream,
        { n: hub.latestSeq(stream) + 1 },
        { key: `tool:${tool}`, whole: true, turn: "in" },
      );
      hub.publish(stream, { n: hub.latestSeq(stream) + 1 }, { turn: "end" });
    };
    return { hub, clock, turn };
  };

  test("a replay from the start leaves out the turns that ended a while ago, and keeps the chat's state and the rest", () => {
    const { hub, clock, turn } = turnHub();
    const commands = { key: "available_commands", latest: true } as const;
    turn("a", "msg-1"); // 1-4
    hub.publish(stream, { n: 5 }, commands);
    turn("b", "msg-2"); // 6-9
    hub.publish(stream, { n: 10 }); // a frame of no turn (a widget)
    clock.now += FILED_AFTER_MS;
    turn("c", "msg-3"); // 11-14, ended just now

    expect(hub.replay(stream, 0)).toEqual({
      frames: [frame(5, 1), frame(10, 6), frame(11), frame(13, 12), frame(14)],
    });
  });

  test("a chat that went back to an earlier message: a replay from the start brings what was said since alone", () => {
    const { hub, turn } = turnHub();
    turn("a", "msg-1"); // 1-4
    hub.publish(stream, { n: 5 }, { turn: "back" });
    expect(hub.replay(stream, 0)).toEqual({ frames: [frame(5, 1)] });
    turn("b", "msg-2"); // 6-9
    expect(hub.replay(stream, 0)).toEqual({
      frames: [frame(5, 1), frame(6), frame(8, 7), frame(9)],
    });
    // One that heard some of it hears the rest as ever.
    expect(hub.replay(stream, 4)).toEqual({
      frames: [frame(5), frame(6), frame(8, 7), frame(9)],
    });
  });

  test("a turn that ended under FILED_AFTER_MS ago stays whole in a replay from the start", () => {
    const { hub, clock, turn } = turnHub();
    turn("a", "msg-1");
    clock.now += FILED_AFTER_MS - 1;

    expect(hub.replay(stream, 0)).toEqual({ frames: [frame(1), frame(3, 2), frame(4)] });
  });

  test("a resume keeps the turns that ended while the page was away", () => {
    const { hub, clock, turn } = turnHub();
    turn("a", "msg-1");
    turn("b", "msg-2");
    clock.now += FILED_AFTER_MS;

    expect(hub.replay(stream, 2)).toEqual({
      frames: [frame(3), frame(4), frame(5), frame(7, 6), frame(8)],
    });
  });
});

/** A chat's events as the chat host sends them, with their parts as the chat's port gives them (`replayPart`). */
describe("a page that opens a chat", () => {
  const stream = chatSessionEventStream(ThreadId.parse("thread-opened"));

  interface Said {
    readonly type: string;
    readonly messageId?: string;
    readonly toolCallId?: string;
    readonly role?: string;
    /** A message's end: all of its text. */
    readonly text?: string;
    /** A running tool: its output so far. */
    readonly output?: string;
    readonly assistantMessageEvent?: {
      readonly type: string;
      readonly contentIndex: number;
      readonly delta: string;
    };
  }

  function partOf(event: Said): ReplayPart {
    switch (event.type) {
      case "agent_start":
        return { turn: "start" };
      case "agent_end":
        return { turn: "end" };
      case "message_update":
        return { key: event.messageId ?? "", turn: "in" };
      case "message_end":
        return {
          key: event.messageId ?? "",
          whole: true,
          turn: event.role === "assistant" ? "filed" : "in",
        };
      case "tool_execution_update":
        return { key: `tool:${event.toolCallId}`, latest: true };
      case "tool_execution_end":
        return { key: `tool:${event.toolCallId}`, whole: true, turn: "in" };
      case "message_start":
      case "tool_execution_start":
        return { turn: "in" };
      default:
        return {};
    }
  }

  /** What a page shows of the chat: each message's text and whether it is written on, and each running tool's output. */
  interface View {
    readonly texts: Map<string, string>;
    readonly written: Set<string>;
    readonly tools: Map<string, string>;
    working: boolean;
  }
  const empty = (): View => ({
    texts: new Map(),
    written: new Set(),
    tools: new Map(),
    working: false,
  });

  function show(view: View, event: Said): void {
    const id = event.messageId ?? event.toolCallId ?? "";
    if (event.type === "agent_start") view.working = true;
    if (event.type === "agent_end") view.working = false;
    if (event.type === "message_start") {
      view.texts.set(id, "");
      view.written.add(id);
    }
    if (event.type === "message_update")
      view.texts.set(id, `${view.texts.get(id)}${event.assistantMessageEvent?.delta}`);
    if (event.type === "message_end") {
      view.texts.set(id, event.text ?? "");
      view.written.delete(id);
    }
    if (event.type === "tool_execution_start") view.tools.set(id, "");
    if (event.type === "tool_execution_update") view.tools.set(id, event.output ?? "");
    if (event.type === "tool_execution_end") view.tools.delete(id);
  }

  /** A chat on a clock of its own, whose file holds each message `FILED_AFTER_MS` after it ended, at the latest. */
  function chat(limit: number) {
    const clock = { now: 1_000_000 };
    const hub = new EventReplayHub(limit, () => clock.now);
    const truth = empty();
    const ended: { readonly id: string; readonly text: string; readonly at: number }[] = [];
    /** What a page saw that heard each event up to a sequence number. */
    const views: View[] = [empty()];
    let count = 0;
    const say = (event: Said) => {
      show(truth, event);
      if (event.type === "message_end")
        ended.push({ id: event.messageId ?? "", text: event.text ?? "", at: clock.now });
      hub.publish(stream, { kind: "event", event }, partOf(event));
      views.push(structuredClone(truth));
    };
    const heard = (view: View, afterSeq: number): View | undefined => {
      const answer = hub.replay(stream, afterSeq);
      if ("error" in answer) return undefined;
      let last = afterSeq;
      for (const { seq, from, payload } of answer.frames) {
        // As the client counts them: no gap that the frame does not name.
        if (last > 0) expect(from ?? seq).toBe(last + 1);
        last = seq;
        show(view, (payload as { readonly event: Said }).event);
      }
      return view;
    };
    return {
      hub,
      clock,
      truth,
      say,
      next: (kind: string) => `${kind}-${++count}`,
      write: (messageId: string, delta: string) =>
        say({
          type: "message_update",
          messageId,
          assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta },
        }),
      /** The page reads the file, then hears the replay from the start; undefined: the server asks it to read again. */
      opened: (): View | undefined => {
        const view = empty();
        for (const { id, text, at } of ended)
          if (clock.now - at >= FILED_AFTER_MS) view.texts.set(id, text);
        return heard(view, 0);
      },
      /** The page heard all up to `seq`, was away, and hears the rest. */
      backFrom: (seq: number): View | undefined =>
        heard(structuredClone(views[seq] ?? empty()), seq),
      sent: () => {
        const answer = hub.replay(stream, 0);
        return "frames" in answer
          ? answer.frames.map(({ payload }) => (payload as { readonly event: Said }).event)
          : undefined;
      },
    };
  }

  const reply = (one: ReturnType<typeof chat>, pieces: number) => {
    const messageId = one.next("message");
    one.say({ type: "message_start", messageId, role: "assistant" });
    for (let n = 0; n < pieces; n += 1) one.write(messageId, `${n} `);
    one.say({
      type: "message_end",
      messageId,
      role: "assistant",
      text: one.truth.texts.get(messageId) ?? "",
    });
  };

  test("a chat at rest: whatever ran before, one answer that brings nothing its file has", () => {
    const one = chat(64);
    for (let turn = 0; turn < 5; turn += 1) {
      one.say({ type: "agent_start" });
      for (let step = 0; step < 10; step += 1) reply(one, 8);
      one.say({ type: "agent_end" });
      one.clock.now += FILED_AFTER_MS;
    }
    expect(one.sent()).toEqual([]);
    expect(one.opened()).toEqual(one.truth);
  });

  test("a long reply still being written comes whole, in one piece, however many updates it took", () => {
    const one = chat(64);
    one.say({ type: "agent_start" });
    one.say({ type: "message_start", messageId: "long", role: "assistant" });
    for (let n = 0; n < 1_000; n += 1) one.write("long", `${n} `);

    expect(one.sent()?.map(({ type }) => type)).toEqual([
      "agent_start",
      "message_start",
      "message_update",
    ]);
    expect(one.opened()).toEqual(one.truth);
  });

  test("a page that missed much of a chat reads it again; few events, or many small ones, still come as they were", () => {
    const missed = (messages: number, chars: number) => {
      const one = chat(256);
      one.say({ type: "agent_start" });
      const seen = one.hub.latestSeq(stream);
      for (let n = 0; n < messages; n += 1) {
        const messageId = one.next("message");
        one.say({ type: "message_start", messageId, role: "assistant" });
        one.say({ type: "message_end", messageId, role: "assistant", text: "x".repeat(chars) });
      }
      return one.backFrom(seen);
    };
    expect(missed(40, 4_000)).toBeUndefined();
    expect(missed(40, 100)).toBeDefined();
    expect(missed(10, 20_000)).toBeDefined();
  });

  test("a page away for a moment goes on in the middle of the reply; one away for long reads the chat again", () => {
    const one = chat(64);
    one.say({ type: "message_start", messageId: "long", role: "assistant" });
    for (let n = 0; n < 500; n += 1) one.write("long", `${n} `);
    const latest = one.hub.latestSeq(stream);

    expect(one.backFrom(latest - 20)).toEqual(one.truth);
    // Its text goes on inside what is kept as one piece: the rest of that piece can not be told apart.
    expect(one.backFrom(100)).toBeUndefined();
  });

  test("a turn that runs for long: only its start, what runs now and what ended just now", () => {
    const one = chat(64);
    one.say({ type: "agent_start" });
    for (let step = 0; step < 4; step += 1) reply(one, 3);
    one.clock.now += FILED_AFTER_MS;
    const toolCallId = "long-command";
    one.say({ type: "tool_execution_start", toolCallId });
    for (let n = 0; n < 200; n += 1)
      one.say({ type: "tool_execution_update", toolCallId, output: `line ${n}` });

    expect(one.sent()?.map(({ type, output }) => output ?? type)).toEqual([
      "agent_start",
      "tool_execution_start",
      "line 199",
    ]);
    expect(one.opened()).toEqual(one.truth);
  });

  test("more ended just now than is kept: the page is asked to read again, until the file surely has it", () => {
    const one = chat(16);
    for (let step = 0; step < 10; step += 1) reply(one, 1);
    expect(one.opened()).toBeUndefined();

    one.clock.now += FILED_AFTER_MS;
    expect(one.opened()).toEqual(one.truth);
  });

  test("a state each page asks for itself is not sent as a chat opens, and still is when it changes", () => {
    const hub = new EventReplayHub();
    const commands = { key: "available_commands", latest: true, asked: true } as const;
    hub.publish(stream, { list: 1 }, commands);
    hub.publish(stream, { n: 2 }, {});
    hub.publish(stream, { list: 3 }, commands);

    const opened = hub.replay(stream, 0);
    expect("frames" in opened && opened.frames.map(({ seq }) => seq)).toEqual([2]);
    const back = hub.replay(stream, 1);
    expect("frames" in back && back.frames.map(({ seq }) => seq)).toEqual([2, 3]);
  });

  test("a command's words are brought until a reply after them is in the file, and not once their notice is closed", () => {
    const clock = { now: 1_000_000 };
    const hub = new EventReplayHub(256, () => clock.now);
    const print = (text: string) => hub.publish(stream, { text }, { passing: true }).seq;
    const brought = () => {
      const opened = hub.replay(stream, 0);
      return "frames" in opened
        ? opened.frames.map(({ payload }) => (payload as { readonly text: string }).text)
        : undefined;
    };
    const usage = print("usage");
    print("tools");
    expect(brought()).toEqual(["usage", "tools"]);
    hub.forget(stream, ({ seq }) => seq === usage);
    expect(brought()).toEqual(["tools"]);

    hub.publish(stream, { text: "a reply ended" }, { turn: "filed" });
    expect(brought()).toEqual(["tools", "a reply ended"]);
    clock.now += FILED_AFTER_MS;
    print("asked since");
    expect(brought()).toEqual(["asked since"]);
  });

  test("any order of events: a page that opens or comes back shows the chat as it is, or reads it again", () => {
    // A generator with a fixed seed, so a failure comes again.
    let seed = 20261224;
    const random = (below: number) => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
      return seed % below;
    };
    let opened = 0;
    let back = 0;
    for (let round = 0; round < 60; round += 1) {
      const one = chat(8 + random(40));
      /** Messages written now, the newest last: another may begin and end inside a reply. */
      const open: string[] = [];
      const tools: string[] = [];
      const steps: (() => void)[] = [
        () => one.write(open.at(-1) ?? "", `${random(100)} `),
        () => {
          const messageId = one.next("message");
          open.push(messageId);
          one.say({ type: "message_start", messageId, role: "assistant" });
        },
        () => {
          const messageId = open.pop() ?? "";
          const text = one.truth.texts.get(messageId) ?? "";
          one.say({ type: "message_end", messageId, role: "assistant", text });
        },
        () => {
          const toolCallId = one.next("tool");
          tools.push(toolCallId);
          one.say({ type: "tool_execution_start", toolCallId });
        },
        () => {
          const toolCallId = tools.at(-1) ?? "";
          one.say({ type: "tool_execution_update", toolCallId, output: `${random(1000)}` });
        },
        () => one.say({ type: "tool_execution_end", toolCallId: tools.pop() ?? "" }),
      ];
      const [write, begin, end, start, run, stop] = steps;
      one.say({ type: "agent_start" });
      for (let at = 0; at < 300; at += 1) {
        one.clock.now += random(3) === 0 ? random(20_000) : random(200);
        // Tools run between the replies, as omp runs them.
        if (open.length > 0) (random(12) === 0 ? end : write)?.();
        else if (tools.length > 0) (random(5) === 0 ? stop : random(5) === 0 ? start : run)?.();
        else (random(3) === 0 ? start : begin)?.();

        const now = one.opened();
        if (now !== undefined) {
          opened += 1;
          // omp's state says whether the chat works; a turn's start that is long gone is not told again.
          now.working = true;
          expect(now).toEqual(one.truth);
        }
        const from = one.hub.latestSeq(stream) - random(60);
        const later = from > 0 ? one.backFrom(from) : undefined;
        if (later !== undefined) {
          back += 1;
          expect(later).toEqual(one.truth);
        }
      }
    }
    // With so little kept, still most pages are told the rest in one answer.
    expect(opened).toBeGreaterThan(60 * 300 * 0.7);
    expect(back).toBeGreaterThan(60 * 300 * 0.3);
  });
});
