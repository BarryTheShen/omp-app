import { expect, test } from "bun:test";
import * as scroll from "../qml/scroll.mjs";

/** Runs the wheel's spring from `offset` and `speed` in steps of `frame` ms; where it is at each step's end. */
function springPath(offset: number, speed: number, frame: number, steps: number): number[] {
  const path: number[] = [];
  let at = offset;
  let v = speed;
  for (let i = 0; i < steps; i += 1) {
    const step = scroll.springStep(at, v, frame);
    at = step.offset;
    v = step.speed;
    path.push(at);
  }
  return path;
}

test("one wheel notch moves as Zen's does: under a third in 50 ms, two thirds in 100, 94 % in 200, at rest by 400", () => {
  // Zen's measured share of a notch's 114 px at 50, 100, 150 and 200 ms: 27 %, 66 %, 87 %, 95 %.
  const path = springPath(-scroll.WHEEL_NOTCH_PX, 0, 50, 8).map((offset) => 1 + offset / scroll.WHEEL_NOTCH_PX);
  expect(path[0]).toBeGreaterThan(0.22);
  expect(path[0]).toBeLessThan(0.35);
  expect(path[1]).toBeGreaterThan(0.6);
  expect(path[1]).toBeLessThan(0.72);
  expect(path[2]).toBeGreaterThan(0.8);
  expect(path[3]).toBeGreaterThan(0.9);
  expect(path[7]).toBe(1);
  // It never passes the aim and comes back.
  for (const share of springPath(-scroll.WHEEL_NOTCH_PX, 0, 5, 120).map((o) => 1 + o / scroll.WHEEL_NOTCH_PX))
    expect(share).toBeLessThanOrEqual(1 + 1e-9);
});

test("a notch during a move keeps the move's speed, and the frames' length does not change the path", () => {
  // Half way through a notch, a second one moves the aim on: the speed carries over, so the next step moves further
  // than a notch from rest would.
  const mid = scroll.springStep(-scroll.WHEEL_NOTCH_PX, 0, 60);
  const chained = scroll.springStep(mid.offset - scroll.WHEEL_NOTCH_PX, mid.speed, 16);
  const fromRest = scroll.springStep(mid.offset - scroll.WHEEL_NOTCH_PX, 0, 16);
  expect(chained.offset - (mid.offset - scroll.WHEEL_NOTCH_PX)).toBeGreaterThan(
    fromRest.offset - (mid.offset - scroll.WHEEL_NOTCH_PX),
  );
  // 8 ms frames and 32 ms frames land in the same place.
  const fine = springPath(-300, 0, 8, 12)[11];
  const coarse = springPath(-300, 0, 32, 3)[2];
  expect(fine).toBeCloseTo(coarse ?? Number.NaN, 6);
});

test("the lift-off speed is the mean of the last samples, skipping ones under 5 ms apart and older than 150 ms", () => {
  const even = [0, 8, 16, 24, 32, 40, 48].map((t) => ({ t, position: t * 2 }));
  expect(scroll.liftOffSpeed(even)).toBeCloseTo(2, 9);
  const jittery = [
    { t: 0, position: 0 },
    { t: 2, position: 100 }, // too close to the one before: skipped
    { t: 10, position: 10 },
    { t: 20, position: 20 },
  ];
  expect(scroll.liftOffSpeed(jittery)).toBeCloseTo(1, 9);
  const stale = [
    { t: 0, position: 0 },
    { t: 10, position: 100 },
    { t: 400, position: 101 },
  ];
  expect(scroll.liftOffSpeed(stale)).toBeCloseTo(1 / 390, 9);
  expect(scroll.liftOffSpeed([{ t: 0, position: 0 }])).toBe(0);
});

test("a glide slows by 0.2 % per ms and goes about 500 times its starting speed (1 px/ms: ~495 px in ~2.3 s)", () => {
  let speed = 1;
  let travelled = 0;
  let elapsed = 0;
  while (true) {
    const step = scroll.flingStep(speed, 16);
    travelled += step.moved;
    elapsed += 16;
    if (step.done) break;
    speed = step.speed;
  }
  expect(travelled).toBeGreaterThan(480);
  expect(travelled).toBeLessThan(500);
  expect(elapsed).toBeGreaterThan(2200);
  expect(elapsed).toBeLessThan(2400);
  expect(scroll.flingDistance(1)).toBeCloseTo(travelled, -1);
  expect(scroll.flingDistance(-3)).toBeLessThan(-1400);
  expect(scroll.flingDistance(0.005)).toBe(0);
  // Steps of any size add up to the same glide.
  let fine = 0;
  let v = 1;
  for (let i = 0; i < 5000; i += 1) {
    const step = scroll.flingStep(v, 1);
    fine += step.moved;
    if (step.done) break;
    v = step.speed;
  }
  expect(fine).toBeCloseTo(scroll.flingDistance(1), 0);
});
