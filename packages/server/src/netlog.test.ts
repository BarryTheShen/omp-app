import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { TailnetPaths } from "./devices/tailnet-paths";
import { NetLog, PING_EVERY_MS, PING_LOST_MS } from "./netlog";

/** A network log on a clock the test moves, writing to memory. */
function logOnClock(paths?: () => Promise<TailnetPaths>) {
  let now = Date.parse("2026-12-20T10:00:00Z");
  const written: { file: string; text: string }[] = [];
  const log = new NetLog({
    dir: "/net",
    now: () => now,
    write: async (file, text) => void written.push({ file, text }),
    ...(paths === undefined ? {} : { paths }),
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

  test("each link says how its device reaches this computer, and when that changes; a moment is told as it was then", async () => {
    let path = "relay tok";
    let asked = 0;
    const { log, lines, tick } = logOnClock(async () => {
      asked += 1;
      return new Map([["100.64.0.7", path]]);
    });
    const start = log.now();
    const fields = { client: "phone", device: "d1", deflate: true, wsDeflate: false };
    // One that did not come over the tailnet has no path to look for.
    log.opened("local", { ...fields, client: "browser" });
    expect(asked).toBe(0);
    const link = log.opened("abc", fields, "100.64.0.7");
    await Promise.resolve();
    tick(PING_EVERY_MS);
    link.ping();
    await Promise.resolve();
    tick(PING_EVERY_MS);
    path = "direct";
    link.ping();
    // Both links' pings come together: Tailscale is asked once for them.
    link.ping();
    await Promise.resolve();
    expect(asked).toBe(3);
    const logged = await lines();
    expect(logged.filter((each) => each.ev === "path")).toEqual([
      { t: "2026-12-20T10:00:00.000Z", ev: "path", id: "abc", path: "relay tok" },
      { t: "2026-12-20T10:00:10.000Z", ev: "path", id: "abc", path: "direct" },
    ]);
    // Its address is only looked up by.
    expect(JSON.stringify(logged)).not.toContain("100.64.0.7");
    const owner = log.ownerOf("abc");
    if (owner === undefined) throw new Error("the link is open");
    expect(log.pathAt(owner, start + 6_000)).toBe("relay tok");
    expect(log.pathAt(owner, start + 11_000)).toBe("direct");
    expect(log.pathAt(owner, start - 60_000)).toBe("relay tok");
    expect(log.pathAt({ client: "browser", device: "d1" }, start)).toBeUndefined();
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
