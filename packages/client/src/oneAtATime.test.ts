import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import { oneAtATime } from "./oneAtATime";

describe("one round at a time", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Work that ends when told to, and how often it began. */
  function work() {
    const ends: { ok: () => void; fails: () => void }[] = [];
    const ask = oneAtATime(
      () =>
        new Promise<void>((resolve, reject) => {
          ends.push({ ok: resolve, fails: () => reject(new Error("no link")) });
        }),
    );
    return { ask, ends };
  }
  const settle = async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  };

  test("the first goes at once; all that ask during it have one more after it", async () => {
    const { ask, ends } = work();
    ask();
    expect(ends).toHaveLength(1);
    for (let gap = 0; gap < 55; gap += 1) ask();
    await settle();
    expect(ends).toHaveLength(1);
    ends[0]?.ok();
    await settle();
    expect(ends).toHaveLength(2);
    ends[1]?.ok();
    await settle();
    expect(ends).toHaveLength(2);
    ask();
    expect(ends).toHaveLength(3);
  });

  test("a round that fails, or is never answered, does not hold up the next for good", async () => {
    const { ask, ends } = work();
    ask();
    ask();
    ends[0]?.fails();
    await settle();
    expect(ends).toHaveLength(2);
    ask();
    vi.advanceTimersByTime(9_000);
    await settle();
    expect(ends).toHaveLength(2);
    vi.advanceTimersByTime(2_000);
    await settle();
    expect(ends).toHaveLength(3);
  });
});
