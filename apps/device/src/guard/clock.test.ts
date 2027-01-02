import { expect, test } from "bun:test";
import { SteadyClock } from "./clock";

test("a clock set back does not stop the guard's time; it follows the clock again once nothing has an end", () => {
  const real = { clock: 1_000_000, boot: 500 };
  const clock = new SteadyClock(
    () => real.clock,
    () => real.boot,
  );
  const pass = (ms: number) => {
    real.clock += ms;
    real.boot += ms;
  };
  pass(60_000);
  expect(clock.now()).toBe(1_060_000);
  // Two hours back: a minute is still a minute.
  real.clock -= 7_200_000;
  pass(60_000);
  expect(clock.now()).toBe(1_120_000);
  clock.follow();
  expect(clock.now()).toBe(real.clock);
  // Ahead it is followed at once: what ends at a time of day ends then.
  real.clock += 7_200_000;
  expect(clock.now()).toBe(real.clock);
});

test("the computer's own time since it was started counts sleep, in milliseconds", () => {
  const clock = new SteadyClock();
  expect(Math.abs(clock.now() - Date.now())).toBeLessThan(50);
});
