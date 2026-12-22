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
  return { link, arrived, run, now: () => now };
}

/** How long the answer `id` took from its sending to its arrival. */
function tookOf(on: ReturnType<typeof line>, id: string, sentAt: number): number {
  const found = on.arrived.find(({ frame }) => frame.type === "result" && frame.id === id);
  return found === undefined ? Number.POSITIVE_INFINITY : found.at - sentAt;
}

describe("a slow link that a busy chat fills", () => {
  test("an answer comes within about a second, however much waits, and nothing is lost or out of order", () => {
    // 30 KB a second and 250 ms there and back: the owner's laptop from China.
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

  test("a chat left behind sends nothing more, and one behind many answers is not starved", () => {
    const on = full();
    on.link.send(text(CHAT, 2, 50));
    on.link.send(text(OTHER, 1, 50));
    on.link.drop(CHAT);
    for (let at = 0; at < 40; at += 1) on.link.send(answer(`a${at}`, 3_000));
    on.run(120_000);
    const got = order(on);
    expect(got).not.toContain(`${CHAT}#2`);
    expect(got.indexOf(`${OTHER}#1`)).toBeLessThan(30);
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
