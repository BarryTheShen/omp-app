import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { EventsReport } from "@omp-app/contracts";
import { Moments, momentsReport } from "./moments";

function setup() {
  const now = Date.parse("2026-12-22T10:00:00Z");
  const written: { file: string; text: string }[] = [];
  const moments = new Moments({
    dir: "/state/moments",
    now: () => now,
    write: async (file, text) => void written.push({ file, text }),
  });
  const lines = async () => {
    await moments.written();
    return written.flatMap((each) =>
      each.text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    );
  };
  const phone = (report: Partial<EventsReport>) =>
    moments.add({ device: "iphone", app: "7d32953 1797931105234", events: [], ...report }, "215a", {
      answer: (call) => (call === "7" ? { serverMs: 20, bytes: 9_000 } : undefined),
      path: (at) => (at < now - 1_000 ? "relay tok" : "direct"),
    });
  return { moments, written, lines, phone, now };
}

describe("the moments a person could notice", () => {
  test("each is a line with its recording and whose it was, and use is counted beside them", async () => {
    const { phone, lines, written, now } = setup();
    phone({
      useMs: 60_000,
      events: [
        {
          type: "wait",
          name: "chat: older messages",
          ms: 3_000,
          at: now - 5_000,
          chat: "01a1",
          steps: [
            { at: 10, what: "answer A1.sessionFileStore.readEntryWindow", took: 2_900, call: "7" },
            { at: 700, what: "ping", took: 1_900 },
          ],
        },
        // Under its line: nothing a person notices, and no line.
        { type: "wait", name: "jobs: list", ms: 300 },
      ],
    });
    const told = await lines();
    expect(written[0]?.file).toBe(join("/state/moments", "2026-12-22.jsonl"));
    expect(told).toEqual([
      {
        t: "2026-12-22T10:00:00.000Z",
        ev: "use",
        device: "iphone",
        id: "215a",
        app: "7d32953 1797931105234",
        ms: 60_000,
      },
      {
        t: "2026-12-22T09:59:55.000Z",
        ev: "moment",
        device: "iphone",
        id: "215a",
        app: "7d32953 1797931105234",
        type: "wait",
        name: "chat: older messages",
        ms: 3_000,
        chat: "01a1",
        noticed: true,
        blame: "network",
        why: "a ping beside it took 1.9 s; waited for A1.sessionFileStore.readEntryWindow (relay tok)",
        parts: { server: 20, network: 2_980 },
        path: "relay tok",
        steps: [
          { at: 10, what: "answer A1.sessionFileStore.readEntryWindow", took: 2_900, call: "7" },
          { at: 700, what: "ping", took: 1_900 },
        ],
      },
    ]);
  });

  test("the hourly report counts them by kind, a minute of use, whose they were and the worst; then starts anew", () => {
    const { phone, moments } = setup();
    phone({ useMs: 20 * 60_000 });
    const older = (ms: number, ping: number) => ({
      type: "wait" as const,
      name: "chat: older messages",
      ms,
      chat: "01a1",
      steps: [
        { at: 10, what: "answer A1.sessionFileStore.readEntryWindow", took: ms - 20, kb: 96 },
        { at: 700, what: "ping", took: ping },
      ],
    });
    phone({
      events: [
        older(1_500, 2_000),
        older(6_400, 250),
        older(2_000, 1_800),
        { type: "hitch", ms: 620, steps: [{ at: 0, what: "drew rows", ms: 500, n: 14 }] },
        // Nobody's hand on the app, and short: written, but not counted.
        { type: "hitch", ms: 220, steps: [{ at: 0, what: "drew rows", ms: 200 }] },
      ],
    });
    const words = momentsReport(moments.take());
    expect(words?.split("\n").slice(1)).toEqual([
      "- iphone (7d32953 1797931105234): 20 min of use, 4 moments, 0.2 a minute. network 2, our design 1, app 1.",
      "  - chat: older messages ×3 (network 2, our design 1, all in chat 01a1); worst 6.4 s: waited for A1.sessionFileStore.readEntryWindow (96 KB) while a ping beside it took 250 ms",
      "  - held ×1 (app 1); worst 0.6 s: drew rows 500 ms",
    ]);
    expect(momentsReport(moments.take())).toBeNull();
  });

  test("an hour of use with nothing to notice says nothing: that is how it should be", () => {
    const { phone, moments } = setup();
    phone({ useMs: 30 * 60_000, events: [{ type: "scroll", ms: 900, frames: 100, worstMs: 20 }] });
    expect(moments.take()).toEqual([]);
    expect(moments.knows("iphone")).toBe(true);
    expect(moments.knows("omp-desktop")).toBe(false);
  });
});
