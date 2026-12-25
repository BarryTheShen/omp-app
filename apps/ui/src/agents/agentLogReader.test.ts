import type { SubagentReadResult } from "@omp-app/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AgentLogReader, type LogPage, type LogPosition } from "./agentLogReader";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A log that grows by a line a second (a line is 10 bytes, its name the second), over a link of `roundTrip` ms. */
function logOver(roundTrip: number, running = true) {
  const began = Date.now();
  const size = () => 1_000 + Math.floor((Date.now() - began) / 1_000) * 10;
  const asked: LogPage[] = [];
  let underWay = 0;
  let most = 0;
  const entries = (from: number, to: number) =>
    Array.from({ length: (to - from) / 10 }, (_, at) => ({ id: `${from + at * 10}` }));
  const page = async (read: LogPage): Promise<SubagentReadResult> => {
    asked.push(read);
    most = Math.max(most, ++underWay);
    await new Promise((resolve) => setTimeout(resolve, roundTrip / 2));
    const to = "fromByte" in read ? size() : (read.before ?? size());
    const from = "fromByte" in read ? read.fromByte : Math.max(0, to - 100);
    await new Promise((resolve) => setTimeout(resolve, roundTrip / 2));
    underWay -= 1;
    return { fromByte: from, nextByte: to, reset: false, entries: entries(from, to) } as never;
  };
  const held: { current: LogPosition | null } = { current: null };
  const older: string[] = [];
  const reader = new AgentLogReader(
    {
      file: "a.jsonl",
      page,
      held,
      shown: () => older.push("shown"),
      failed: () => undefined,
      older: (now) => older.push(now),
    },
    running,
  );
  return { reader, held, asked, size, older, most: () => most };
}

test("on a slow line it stays a few seconds behind, however long it is watched, one read at a time", async () => {
  const { reader, held, size, most } = logOver(900);
  await vi.advanceTimersByTimeAsync(120_000);
  expect((size() - (held.current?.nextByte ?? 0)) / 10).toBeLessThanOrEqual(4);
  expect(most()).toBe(1);
  reader.stop();
});

test("older steps come after the read that is on its way, not after all the news", async () => {
  const { reader, held, older } = logOver(900);
  await vi.advanceTimersByTimeAsync(60_000);
  const start = held.current?.start ?? 0;
  reader.loadOlder();
  expect(older.at(-1)).toBe("loading");
  await vi.advanceTimersByTimeAsync(1_800);
  expect(held.current?.start).toBe(start - 100);
  const ids = held.current?.entries.map(({ id }) => Number(id)) ?? [];
  expect(ids).toEqual([...ids].sort((a, b) => a - b));
  expect(new Set(ids).size).toBe(ids.length);
  reader.stop();
});

test("an agent that has ended is read once, and its older steps when they are wanted", async () => {
  const { reader, held, asked } = logOver(100, false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(asked).toHaveLength(1);
  reader.loadOlder();
  await vi.advanceTimersByTimeAsync(200);
  expect(asked).toHaveLength(2);
  expect(held.current?.start).toBeLessThan(900);
});
