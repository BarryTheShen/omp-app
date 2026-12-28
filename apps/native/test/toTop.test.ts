import "./fakeReactNative";
import { expect, jest, test } from "bun:test";

const { ToTop } = await import("../src/toTop");

test("on iPadOS 26 no list goes to its top for a finger right under the clock", () => {
  jest.useFakeTimers();
  try {
    const tops = new ToTop(false);
    tops.clock = 32;
    const heard: boolean[] = [];
    const leave = tops.hear(() => heard.push(tops.may));
    // The clock, and a message further down.
    tops.finger(12);
    tops.finger(600);
    expect(tops.may).toBe(true);
    // A button right under the clock: until iPadOS would have begun the glide.
    tops.finger(44);
    expect(tops.may).toBe(false);
    // A finger further down changes nothing about that.
    tops.finger(600);
    jest.advanceTimersByTime(900);
    expect(tops.may).toBe(false);
    jest.advanceTimersByTime(200);
    expect(tops.may).toBe(true);
    // The clock right after a button.
    tops.finger(44);
    tops.finger(12);
    expect(tops.may).toBe(true);
    jest.advanceTimersByTime(2_000);
    expect(heard).toEqual([false, true, false, true]);
    leave();
    tops.finger(44);
    expect(heard).toHaveLength(4);
  } finally {
    jest.useRealTimers();
  }
});

test("where iOS tells the clock from what is under it, a list always may", () => {
  const tops = new ToTop(true);
  tops.finger(44);
  expect(tops.may).toBe(true);
});
