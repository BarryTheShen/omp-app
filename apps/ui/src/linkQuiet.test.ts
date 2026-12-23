import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { whenLinkQuiet, whenNoneWaits } from "./linkQuiet";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("work for later starts once the link is quiet with every answer in, and after 30 seconds at the latest", async () => {
  const link = { quiet: 0, callsWaiting: 0, quietMs: () => link.quiet };
  const ran = vi.fn();
  whenLinkQuiet(link, ran);
  // Two seconds are the least, however quiet it is; a frame that came just now puts it off.
  link.quiet = 5_000;
  await vi.advanceTimersByTimeAsync(1_900);
  expect(ran).not.toHaveBeenCalled();
  link.quiet = 100;
  await vi.advanceTimersByTimeAsync(1_000);
  expect(ran).not.toHaveBeenCalled();
  // A stall: nothing comes, but an answer is still on its way.
  link.quiet = 5_000;
  link.callsWaiting = 1;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(ran).not.toHaveBeenCalled();
  link.callsWaiting = 0;
  await vi.advanceTimersByTimeAsync(500);
  expect(ran).toHaveBeenCalledTimes(1);

  link.callsWaiting = 1;
  const late = vi.fn();
  whenLinkQuiet(link, late);
  await vi.advanceTimersByTimeAsync(29_000);
  expect(late).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_500);
  expect(late).toHaveBeenCalledTimes(1);
});

test("what loads ahead goes as soon as no call waits, however much else comes, and not for ever behind one that hangs", async () => {
  const link = { callsWaiting: 1, quietMs: () => 0 };
  const went = vi.fn();
  void whenNoneWaits(link).then(went);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(went).not.toHaveBeenCalled();
  link.callsWaiting = 0;
  await vi.advanceTimersByTimeAsync(100);
  expect(went).toHaveBeenCalledTimes(1);

  link.callsWaiting = 1;
  void whenNoneWaits(link).then(went);
  await vi.advanceTimersByTimeAsync(10_100);
  expect(went).toHaveBeenCalledTimes(2);
});
