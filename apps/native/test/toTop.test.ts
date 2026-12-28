import "./fakeReactNative";
import { expect, jest, test } from "bun:test";

const { ToTop } = await import("../src/toTop");

test("on iPadOS 26 a list goes to its top for a finger on the clock alone", () => {
  jest.useFakeTimers();
  try {
    const tops = new ToTop(false);
    tops.clock = 32;
    const heard: boolean[] = [];
    const leave = tops.hear(() => heard.push(tops.may));
    // A button right under the clock.
    tops.finger(44);
    expect(tops.may).toBe(false);
    // The clock: until iPadOS has begun the glide, or not.
    tops.finger(12);
    expect(tops.may).toBe(true);
    jest.advanceTimersByTime(900);
    expect(tops.may).toBe(true);
    jest.advanceTimersByTime(200);
    expect(tops.may).toBe(false);
    // A button tapped right after the clock.
    tops.finger(12);
    tops.finger(44);
    expect(tops.may).toBe(false);
    jest.advanceTimersByTime(2_000);
    expect(heard).toEqual([true, false, true, false]);
    leave();
    tops.finger(12);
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
