import { describe, expect, test } from "bun:test";
import { type ServerFrame, StreamKey } from "@omp-app/contracts";
import { PacedLink } from "./paced-link";

const CHAT = StreamKey.parse("A0.chatSession/event/chat-1");
const OTHER = StreamKey.parse("A0.chatSession/event/chat-2");
const THREADS = StreamKey.parse("A0.threads/changed");

const answer = (id: string, size = 100): ServerFrame =>
  ({ type: "result", id, ok: true, value: "x".repeat(size) }) as unknown as ServerFrame;
const event = (stream: StreamKey, seq: number, payload: unknown): ServerFrame =>
  ({ type: "event", stream, seq, payload }) as unknown as ServerFrame;
const text = (stream: StreamKey, seq: number, size: number): ServerFrame =>
  event(stream, seq, { kind: "event", event: { type: "message_end", text: "y".repeat(size) } });
const delta = (seq: number, words: string, messageId = "m"): ServerFrame =>
  event(CHAT, seq, {
    kind: "event",
    event: {
      type: "message_update",
      messageId,
      message: { role: "assistant" },
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: words },
    },
  });

/**
 * A link that carries `bytesPerMs` with `tripMs` there and back, one frame after the other as they were written, and
 * answers each ping when it gets there. `run` lets time pass.
 */
function line(bytesPerMs: number, tripMs: number, pongs = true) {
  let now = 1_000;
  let busyUntil = now;
  const arrived: { frame: ServerFrame; at: number; written: number }[] = [];
  let due: { at: number; act: () => void }[] = [];
  const link = new PacedLink({
    now: () => now,
    write: (frame) => {
      const size = JSON.stringify(frame).length;
      const written = now;
      busyUntil = Math.max(busyUntil, now) + size / bytesPerMs;
      due.push({
        at: busyUntil + tripMs / 2,
        act: () => arrived.push({ frame, at: now, written }),
      });
      return size;
    },
    ping: (id) => {
      busyUntil = Math.max(busyUntil, now);
      if (pongs) due.push({ at: busyUntil + tripMs, act: () => link.pong(id) });
    },
  });
  const run = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      due.sort((a, b) => a.at - b.at);
      const next = due[0];
      if (next === undefined || next.at > end) break;
      due = due.slice(1);
      now = next.at;
      next.act();
    }
    now = end;
  };
  // As a server does: the page's first words come a round trip after the link opened.
  link.open();
  run(tripMs * 2);
  /** Nothing gets through for `ms`: what is on its way comes that much later. */
  const stall = (ms: number): void => {
    busyUntil = Math.max(busyUntil, now) + ms;
    due = due.map((each) => ({ ...each, at: each.at + ms }));
    run(ms);
  };
  return { link, arrived, run, stall, now: () => now };
}

/** How long the answer `id` took from its sending to its arrival. */
function tookOf(on: ReturnType<typeof line>, id: string, sentAt: number): number {
  const found = on.arrived.find(({ frame }) => frame.type === "result" && frame.id === id);
  return found === undefined ? Number.POSITIVE_INFINITY : found.at - sentAt;
}

describe("a slow link that a busy chat fills", () => {
  test("an answer comes within about a second, however much waits, and nothing is lost or out of order", () => {
    // 30 KB a second and 250 ms there and back: a laptop on a cross-border link.
    const on = line(30, 250);
    for (let seq = 1; seq <= 200; seq += 1) on.link.send(text(CHAT, seq, 10_000));
    on.run(20_000);
    const asked = on.now();
    on.link.send(answer("thread-opened"));
    on.run(5_000);
    // Behind what was on the line and at most one frame of 10 KB more.
    expect(tookOf(on, "thread-opened", asked)).toBeLessThan(1_600);
    on.run(120_000);
    const seqs = on.arrived.flatMap(({ frame }) => (frame.type === "event" ? [frame.seq] : []));
    expect(seqs).toEqual(Array.from({ length: 200 }, (_, at) => at + 1));
    expect(on.link.state.waiting).toBe(0);
  });

  test("a page's start answers are not held for one another, however slow the line", () => {
    const on = line(30, 600);
    const asked = on.now();
    for (let id = 1; id <= 8; id += 1) on.link.send(answer(`window-${id}`, 10_000));
    // All handed over at once: the line itself is what they wait for.
    expect(on.link.state.waiting).toBe(0);
    on.run(20_000);
    expect(tookOf(on, "window-8", asked)).toBeLessThan((8 * 10_100) / 30 + 600);
  });

  test("a line that stalls now and then, as one that loses packets does, is still used in between", () => {
    const on = line(30, 250);
    for (let seq = 1; seq <= 60; seq += 1) on.link.send(text(CHAT, seq, 5_000));
    // 0.8 s of nothing every 2 s: 60 % of the time is left, and most of that has to be used.
    for (let round = 0; round < 60; round += 1) {
      on.run(1_200);
      on.stall(800);
    }
    const last = on.arrived.at(-1);
    expect(on.arrived.filter(({ frame }) => frame.type === "event")).toHaveLength(60);
    expect((last?.at ?? Number.POSITIVE_INFINITY) - 1_000).toBeLessThan(
      (305_000 / 30 / 0.6) * 1.35,
    );
  });

  test("the link stays used: a long transfer takes little longer than the link itself needs", () => {
    const on = line(30, 250);
    for (let seq = 1; seq <= 100; seq += 1) on.link.send(text(CHAT, seq, 10_000));
    on.run(200_000);
    const last = on.arrived.at(-1);
    expect((last?.at ?? Number.POSITIVE_INFINITY) - 1_000).toBeLessThan((1_010_000 / 30) * 1.15);
  });

  test("on a fast link nothing waits for long: 20 MB in little more than their own time", () => {
    const on = line(12_000, 40);
    for (let seq = 1; seq <= 200; seq += 1) on.link.send(text(CHAT, seq, 100_000));
    on.run(60_000);
    expect(on.arrived).toHaveLength(200);
    expect((on.arrived.at(-1)?.at ?? 0) - 1_000).toBeLessThan(20_000_000 / 12_000 + 1_000);
  });
});

describe("what goes first", () => {
  /** A link that is full for two seconds, so what comes next waits for its turn. */
  function full() {
    const on = line(30, 200);
    on.link.send(text(CHAT, 1, 60_000));
    return on;
  }
  const order = (on: ReturnType<typeof line>) =>
    on.arrived
      .slice(1)
      .map(({ frame }) =>
        frame.type === "event" ? `${frame.stream}#${frame.seq}` : (frame as { id: string }).id,
      );

  test("answers and small news in their order, then the chats by turns", () => {
    const on = full();
    on.link.send(text(CHAT, 2, 50));
    on.link.send(text(CHAT, 3, 50));
    on.link.send(text(OTHER, 1, 50));
    on.link.send(event(THREADS, 1, { id: "t" }));
    on.link.send(answer("a"));
    on.run(60_000);
    expect(order(on)).toEqual([`${THREADS}#1`, "a", `${CHAT}#2`, `${OTHER}#1`, `${CHAT}#3`]);
  });

  test("an answer that belongs to a stream stays behind what that stream has waiting", () => {
    const on = full();
    on.link.send(text(CHAT, 2, 50));
    on.link.send(answer("chat's own"), CHAT);
    on.link.send(answer("any other"));
    on.run(60_000);
    expect(order(on)).toEqual(["any other", `${CHAT}#2`, "chat's own"]);
  });
  test("a chat's answer with none of its events before it waits in its order among the answers, not behind them all", () => {
    const on = full();
    on.link.send(answer("before"));
    on.run(10);
    on.link.send(answer("chat's state"), CHAT);
    on.run(10);
    on.link.send(answer("a list", 5_000));
    on.link.send(text(CHAT, 2, 50));
    on.run(60_000);
    expect(order(on)).toEqual(["before", "chat's state", "a list", `${CHAT}#2`]);
  });

  test("a chat left behind sends nothing more, and one behind many answers is not starved", () => {
    const on = full();
    on.link.send(text(CHAT, 2, 50));
    on.link.send(text(OTHER, 1, 50));
    on.link.drop(CHAT);
    for (let at = 0; at < 100; at += 1) on.link.send(answer(`a${at}`, 3_000));
    on.run(120_000);
    const got = order(on);
    expect(got).not.toContain(`${CHAT}#2`);
    expect(got.indexOf(`${OTHER}#1`)).toBeLessThan(60);
  });
});

test("a moving page in the Browser panel holds up nothing: only its newest picture waits, and none counts as lost", () => {
  const PAGE = StreamKey.parse("A0.browser/frame/tab-1");
  const on = line(100, 240);
  let sentAt = 0;
  let seq = 0;
  for (let ms = 0; ms < 60_000; ms += 200) {
    seq += 1;
    on.link.send(event(PAGE, seq, { data: "z".repeat(60_000), width: 1, height: 1 }));
    if (ms % 1_000 === 0) on.link.send(text(CHAT, ms / 1_000 + 1, 500));
    if (ms === 40_000) {
      sentAt = on.now();
      on.link.send(answer("asked"));
    }
    on.run(200);
  }
  expect(tookOf(on, "asked", sentAt)).toBeLessThan(2_000);
  const pictures = on.arrived.flatMap(({ frame }) =>
    frame.type === "event" && frame.stream === PAGE ? [frame] : [],
  );
  // The link carries about one and a half a second of the five there are.
  expect(pictures.length).toBeGreaterThan(40);
  expect(seq - (pictures.at(-1)?.seq ?? 0)).toBeLessThan(15);
  let last = 0;
  for (const picture of pictures) {
    expect(picture.from ?? picture.seq).toBe(last + 1);
    last = picture.seq;
  }
  // The chat's own events went on meanwhile.
  expect(
    on.arrived.filter(({ frame }) => frame.type === "event" && frame.stream === CHAT).length,
  ).toBeGreaterThan(50);
  on.link.send(event(PAGE, seq + 1, { data: "z", width: 1, height: 1 }));
  on.link.drop(PAGE);
  on.run(10_000);
  expect(on.link.state.waiting).toBe(0);
});

describe("a chat too far behind on its link", () => {
  const seqsOf = (on: ReturnType<typeof line>, stream: StreamKey): number[] =>
    on.arrived.flatMap(({ frame }) =>
      frame.type === "event" && frame.stream === stream ? [frame.seq] : [],
    );

  /** How often an event came that did not follow the one before it: for each the app reads the chat again. */
  const gapsIn = (seqs: readonly number[]): number =>
    seqs.filter((seq, at) => at > 0 && seq !== (seqs[at - 1] ?? 0) + 1).length;

  for (const [link, bytesPerMs] of [
    ["phone's", 250],
    ["home", 10_000],
  ] as const)
    test(`half an hour frozen behind other apps on a ${link} link: a few frames, and one gap that tells of the rest`, () => {
      const on = line(bytesPerMs, 300);
      // The chat has filled the link before: the server knows what it carries.
      on.link.send(text(CHAT, 1, 20_000_000));
      on.run(120_000);
      // iOS froze the app: nothing gets through, and the chat goes on, one event a second and a half.
      const from = on.arrived.length;
      for (let seq = 2; seq <= 1_201; seq += 1) {
        on.link.send(text(CHAT, seq, 500));
        on.stall(1_500);
      }
      on.link.send(answer("ends-the-turn"), CHAT);
      on.run(10_000);
      const seqs = seqsOf(on, CHAT);
      // What was on its way as it froze, in order; then at most a few, the newest among them.
      expect(on.arrived.length - from).toBeLessThan(100);
      expect(seqs.at(-1)).toBe(1_201);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(gapsIn(seqs)).toBe(1);
      expect(tookOf(on, "ends-the-turn", 0)).toBeLessThan(Number.POSITIVE_INFINITY);
      expect(on.link.state.waiting).toBe(0);
    });

  test("a page that opens a chat gets all of its replay, however long the line is held up", () => {
    const on = line(250, 300);
    // Something else is on its way, and nothing gets through for half a minute.
    on.link.send(answer("window", 200_000));
    on.stall(30_000);
    for (let seq = 1; seq <= 256; seq += 1) on.link.send(text(CHAT, seq, 500));
    on.run(20_000);
    expect(seqsOf(on, CHAT)).toEqual(Array.from({ length: 256 }, (_, at) => at + 1));
  });

  test("a line that drops out for ten seconds loses nothing", () => {
    const on = line(250, 300);
    for (let seq = 1; seq <= 200; seq += 1) {
      on.link.send(text(CHAT, seq, 3_000));
      if (seq % 60 === 0) on.stall(10_000);
      else on.run(100);
    }
    on.run(20_000);
    expect(seqsOf(on, CHAT)).toEqual(Array.from({ length: 200 }, (_, at) => at + 1));
  });

  test("a line that carries less than its chat says lets go of what the hub would not keep either", () => {
    const on = line(5, 300);
    for (let seq = 1; seq <= 600; seq += 1) {
      on.link.send(text(CHAT, seq, 2_000));
      on.run(100);
    }
    on.run(200_000);
    const seqs = seqsOf(on, CHAT);
    expect(seqs.length).toBeLessThan(500);
    expect(seqs.at(-1)).toBe(600);
  });
});

describe("what waits goes as one", () => {
  const events = (on: ReturnType<typeof line>) =>
    on.arrived.flatMap(({ frame }) => (frame.type === "event" ? [frame] : []));

  test("a reply's increments are joined, and say which events they stand for", () => {
    const on = line(10, 200);
    on.link.send(text(CHAT, 1, 60_000));
    for (const [at, words] of ["one ", "two ", "three"].entries())
      on.link.send(delta(2 + at, words));
    on.link.send(delta(5, "next message", "n"));
    on.run(60_000);
    const [, joined, next] = events(on);
    expect(joined).toMatchObject({ from: 2, seq: 4 });
    expect(joined?.payload).toMatchObject({
      event: { messageId: "m", assistantMessageEvent: { delta: "one two three" } },
    });
    expect(next).toMatchObject({ seq: 5 });
    expect(next).not.toHaveProperty("from");
  });

  test("of a running tool only its last state goes, and two tools stay apart", () => {
    const tool = (seq: number, toolCallId: string, out: string) =>
      event(CHAT, seq, {
        kind: "event",
        event: { type: "tool_execution_update", toolCallId, partialResult: out },
      });
    const on = line(10, 200);
    on.link.send(text(CHAT, 1, 60_000));
    on.link.send(tool(2, "a", "1"));
    on.link.send(tool(3, "a", "12"));
    on.link.send(tool(4, "b", "x"));
    on.link.send(tool(5, "a", "123"));
    on.run(60_000);
    expect(
      events(on)
        .slice(1)
        .map(({ seq, from }) => [from ?? seq, seq]),
    ).toEqual([
      [2, 3],
      [4, 4],
      [5, 5],
    ]);
  });

  test("on a link with room each increment goes at once, as it came", () => {
    const on = line(1_000, 20);
    on.link.send(delta(1, "one "));
    on.link.send(delta(2, "two"));
    on.run(1_000);
    expect(events(on).map(({ seq }) => seq)).toEqual([1, 2]);
  });
});

test("a client that never answers a ping still gets everything", () => {
  const timers: (() => void)[] = [];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((act: () => void) => {
    timers.push(act);
    return { unref() {} };
  }) as unknown as typeof setTimeout;
  try {
    const on = line(30, 250, false);
    for (let seq = 1; seq <= 50; seq += 1) on.link.send(text(CHAT, seq, 10_000));
    on.run(10_000);
    expect(on.arrived.length).toBeLessThan(10);
    for (const act of timers) act();
    on.run(60_000);
    expect(on.arrived).toHaveLength(50);
  } finally {
    globalThis.setTimeout = real;
  }
});

test("once closed it sends nothing and says so", () => {
  const on = line(30, 250);
  on.link.close();
  expect(() => on.link.send(answer("late"))).toThrow("closed");
});
