import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { NetLog, PING_LOST_MS } from "./netlog";

/** A network log on a clock the test moves, writing to memory. */
function logOnClock() {
  let now = Date.parse("2026-12-20T10:00:00Z");
  const written: { file: string; text: string }[] = [];
  const log = new NetLog({
    dir: "/net",
    now: () => now,
    write: async (file, text) => void written.push({ file, text }),
  });
  const lines = async () => {
    await log.flush();
    return written.flatMap((each) =>
      each.text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    );
  };
  const tick = (ms: number): void => {
    now += ms;
  };
  return { log, lines, tick, written };
}

describe("the network log", () => {
  test("a call is logged with its request and answer sizes and the server's time", async () => {
    const { log, lines, tick } = logOnClock();
    const link = log.opened("abc", {
      client: "phone",
      device: "d1",
      deflate: true,
      wsDeflate: false,
    });
    link.received(
      JSON.stringify({
        type: "call",
        id: "7",
        port: "A0.chatSession",
        method: "request",
        args: { method: "get_state" },
      }),
    );
    tick(40);
    link.sent({ type: "result", id: "7", ok: true, value: {} }, 2_000, 500);
    expect((await lines()).find((each) => each.ev === "call")).toMatchObject({
      id: "abc",
      kind: "A0.chatSession.request:get_state",
      out: 2_000,
      sent: 500,
      server_ms: 40,
      ok: true,
    });
  });

  test("round trips come from answered pings; an unanswered one is logged lost", async () => {
    const { log, lines, tick } = logOnClock();
    const link = log.opened("abc", {
      client: "phone",
      device: null,
      deflate: false,
      wsDeflate: false,
    });
    const first = link.ping();
    tick(250);
    link.pong(first, 1_024);
    link.ping();
    tick(PING_LOST_MS + 1);
    link.ping();
    const logged = await lines();
    expect(logged.filter((each) => each.ev === "rtt")).toEqual([
      expect.objectContaining({ ms: 250, buffered: 1_024 }),
    ]);
    expect(logged.filter((each) => each.ev === "rtt_miss")).toHaveLength(1);
  });

  test("a closed link says what it carried by kind, the biggest first, into the day's file", async () => {
    const { log, lines, written } = logOnClock();
    const link = log.opened("abc", {
      client: "phone",
      device: null,
      deflate: false,
      wsDeflate: false,
    });
    link.sent(
      {
        type: "event",
        stream: "s",
        seq: 1,
        payload: { kind: "event", event: { type: "message_update" } },
      },
      100,
      100,
    );
    link.sent(
      {
        type: "event",
        stream: "s",
        seq: 2,
        payload: { kind: "event", event: { type: "tool_execution_end" } },
      },
      9_000,
      9_000,
    );
    link.sent(
      {
        type: "event",
        stream: "s",
        seq: 3,
        payload: { kind: "event", event: { type: "message_update" } },
      },
      100,
      100,
    );
    log.closed(link, { code: 1006 });
    const close = (await lines()).find((each) => each.ev === "close");
    expect(Object.entries(close.kinds)).toEqual([
      ["event:tool_execution_end", [1, 9_000]],
      ["event:message_update", [2, 200]],
    ]);
    expect(written[0]?.file).toBe(join("/net", "2026-12-20.jsonl"));
  });
});
