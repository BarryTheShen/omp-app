import { expect, test } from "bun:test";
import * as scroll from "../qml/scroll.mjs";

test("a wheel move lasts twice the notches' spacing, 50 to 200 ms; a lone notch 200 ms (Firefox's release defaults)", () => {
  expect(scroll.wheelDuration([0])).toBe(200);
  expect(scroll.wheelDuration([0, 50, 100, 150])).toBe(100);
  expect(scroll.wheelDuration([0, 10, 20, 30])).toBe(50);
  expect(scroll.wheelDuration([0, 400, 800, 1200])).toBe(200);
  // Two quick notches after a pause: the seed spacing still weighs in.
  expect(scroll.wheelDuration([0, 40])).toBeCloseTo(((100 + 100 + 40) / 3) * 2, 6);
});

test("a wheel move ends where it aims, at rest, and a notch during a move keeps its speed", () => {
  const end = scroll.wheelAt(0, 0, 100, 200, 200);
  expect(end).toEqual({ position: 100, speed: 0, done: true });
  // From rest it starts at rest and passes half way at half time.
  expect(scroll.wheelAt(0, 0, 100, 200, 0).speed).toBe(0);
  expect(scroll.wheelAt(0, 0, 100, 200, 100).position).toBeCloseTo(50, 6);
  // Retargeted mid-move: the new move starts at the old move's position and speed.
  const mid = scroll.wheelAt(0, 0, 100, 200, 100);
  const again = scroll.wheelAt(mid.position, mid.speed, 200, 150, 0);
  expect(again.position).toBeCloseTo(mid.position, 6);
  expect(again.speed).toBeCloseTo(mid.speed, 6);
  // Its position only grows on the way (no overshoot back).
  let last = -1;
  for (let t = 0; t <= 150; t += 5) {
    const at = scroll.wheelAt(mid.position, mid.speed, 200, 150, t).position;
    expect(at).toBeGreaterThanOrEqual(last - 1e-9);
    last = at;
  }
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
