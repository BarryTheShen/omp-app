import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ListHold } from "./listHold";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A hold, and each change of it as its rows hear it. */
function watched(): { hold: ListHold; heard: boolean[] } {
  const hold = new ListHold();
  const heard: boolean[] = [];
  hold.subscribe(() => heard.push(hold.get()));
  return { hold, heard };
}

test("a mouse that moves holds the rows; one that lies still lets them go after two seconds", () => {
  const { hold, heard } = watched();
  for (let moves = 0; moves < 10; moves += 1) {
    hold.moved();
    vi.advanceTimersByTime(1_500);
    expect(hold.get()).toBe(true);
  }
  vi.advanceTimersByTime(499);
  expect(hold.get()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(hold.get()).toBe(false);
  hold.moved();
  expect(heard).toEqual([true, false, true]);
});

test("a mouse that leaves lets them go at once, and nothing of it is left for a finger", () => {
  const { hold, heard } = watched();
  hold.moved();
  hold.set(false);
  expect(hold.get()).toBe(false);
  hold.set(true);
  vi.advanceTimersByTime(10_000);
  expect(hold.get()).toBe(true);
  expect(heard).toEqual([true, false, true]);
});
