import "./fakeReactNative";
import { expect, jest, test } from "bun:test";

const { ToTop } = await import("../src/toTop");

test("on iPadOS 26 no list goes to its top for a button right under the clock", () => {
  jest.useFakeTimers();
  try {
    const tops = new ToTop(100);
    tops.clock = 32;
    const heard: boolean[] = [];
    const leave = tops.hear(() => heard.push(tops.may));
    // The clock, the bar between its buttons, and a button further down.
    tops.finger(12, false);
    tops.finger(50, false);
    tops.finger(600, true);
    expect(tops.may).toBe(true);
    // A button right under the clock: until iPadOS would have begun the glide.
    tops.finger(44, true);
    expect(tops.may).toBe(false);
    // A finger further down changes nothing about that.
    tops.finger(600, false);
    jest.advanceTimersByTime(900);
    expect(tops.may).toBe(false);
    jest.advanceTimersByTime(200);
    expect(tops.may).toBe(true);
    // The clock right after a button.
    tops.finger(44, true);
    tops.finger(12, false);
    expect(tops.may).toBe(true);
    jest.advanceTimersByTime(2_000);
    expect(heard).toEqual([false, true, false, true]);
    leave();
    tops.finger(44, true);
    expect(heard).toHaveLength(4);
    expect([12, 132, 133].map((y) => tops.onClock(y, false))).toEqual([true, true, false]);
    expect([12, 44].map((y) => tops.onClock(y, true))).toEqual([true, false]);
  } finally {
    jest.useRealTimers();
  }
});

test("where iOS tells the clock from what is under it, a list always may, and only the clock's strip counts", () => {
  const tops = new ToTop(0);
  tops.clock = 59;
  tops.finger(70, true);
  expect(tops.may).toBe(true);
  expect([59, 60].map((y) => tops.onClock(y, false))).toEqual([true, false]);
});
