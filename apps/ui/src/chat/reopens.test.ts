import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { LinkReopens } from "./reopens";
import { ChatStore } from "./store";

describe("the opens a pane makes by itself", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** The chat goes live and stays so for `ms`; then its pane wants to open it afresh. */
  const liveFor = (reopens: LinkReopens, ms: number): boolean => {
    const store = new ChatStore();
    const stop = reopens.follow(store);
    store.setPhase("live");
    vi.advanceTimersByTime(ms);
    stop();
    return reopens.take("chat");
  };

  test("a page open for days has them again for each trouble", () => {
    const reopens = new LinkReopens();
    for (let update = 1; update <= 10; update += 1) expect(liveFor(reopens, 3_600_000)).toBe(true);
  });

  test("a chat that ends as soon as it is open is opened three times", () => {
    const reopens = new LinkReopens();
    expect([1, 2, 3, 4].map(() => liveFor(reopens, 1_000))).toEqual([true, true, true, false]);
  });
});
