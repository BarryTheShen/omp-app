import { expect, test } from "bun:test";
import { isScroll, noTrack, SIDE_START, sideStep, trackFrom } from "../src/sideSwipe";

/** Walks a touch from (0, 0) through `points` (relative); the first point where the swipe (`way`) takes over, or -1. */
function takesOverAt(points: readonly (readonly [number, number])[], way: 1 | -1): number {
  let track = trackFrom(0, 0);
  for (const [index, [x, y]] of points.entries()) {
    const step = sideStep(track, x, y, way);
    if (step.takeOver) return index;
    track = step.track;
  }
  return -1;
}

/** Points every `step` pt along a straight line from `from` to `to`. */
function line(
  from: readonly [number, number],
  to: readonly [number, number],
  steps: number,
): [number, number][] {
  return Array.from({ length: steps }, (_, i) => {
    const t = (i + 1) / steps;
    return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t] as [number, number];
  });
}

test("a start that curls up, then goes sideways, is a swipe: the whole path decides, not its first points", () => {
  // 12 pt up first (the old rule gave up at 9), then left.
  const path = [...line([0, 0], [-3, -12], 4), ...line([-3, -12], [-80, -18], 10)];
  expect(takesOverAt(path, -1)).toBeGreaterThan(-1);
  // The same path does not open the swipe the other way.
  expect(takesOverAt(path, 1)).toBe(-1);
});

test("a scroll stays a scroll, also with the drift of a thumb", () => {
  expect(takesOverAt(line([0, 0], [0, -300], 30), -1)).toBe(-1);
  // Slow reading that drifts sideways as it goes: 40 pt sideways over 300 pt down.
  expect(takesOverAt(line([0, 0], [-40, 300], 40), -1)).toBe(-1);
  // A steep diagonal, 50°.
  expect(takesOverAt(line([0, 0], [-84, -100], 20), -1)).toBe(-1);
});

test("a clear sideways run takes over a scroll that already started", () => {
  const scroll = line([0, 0], [0, -120], 12);
  const turn = line([0, -120], [-70, -126], 7);
  const at = takesOverAt([...scroll, ...turn], -1);
  expect(at).toBeGreaterThanOrEqual(scroll.length);
  // A run that keeps going up or down as much as sideways does not.
  expect(takesOverAt([...scroll, ...line([0, -120], [-70, -190], 7)], -1)).toBe(-1);
});

test("a track whose touch-down was missed starts at its first point, so the whole path still decides", () => {
  let track = noTrack();
  // The touch is first seen at (300, 600) on the screen, then curls up and goes left.
  const path = [...line([300, 600], [297, 588], 4), ...line([297, 588], [220, 582], 10)];
  let at = -1;
  for (const [index, [x, y]] of path.entries()) {
    const step = sideStep(track, x, y, -1);
    if (step.takeOver) {
      at = index;
      break;
    }
    track = step.track;
  }
  // Measured from the screen's corner it would read as a scroll, and only a 60 pt run could open it.
  expect(at).toBeGreaterThan(-1);
  expect(300 - (path[at]?.[0] ?? Number.NaN)).toBeLessThan(60);
});

test("a quick swipe with a slant is one at the first look at it, which is far up already", () => {
  // 20° up at 3,000 pt a second, first seen after a 60th of it.
  expect(sideStep(trackFrom(3, 500), 50, 483, 1, SIDE_START).takeOver).toBe(true);
  // As steep as a scroll it is none, and neither is one the other way.
  expect(sideStep(trackFrom(3, 500), 30, 460, 1, SIDE_START).takeOver).toBe(false);
  expect(sideStep(trackFrom(103, 500), 56, 483, 1, SIDE_START).takeOver).toBe(false);
});

test("a row leaves a touch steeper than a side swipe to its list, however far its first point is", () => {
  const row = trackFrom(0, 0);
  for (const far of [12, 60]) {
    // 36 degrees: the row's. 50 degrees, up or down, either way: the list's.
    expect(isScroll(row, far * 0.81, -far * 0.59)).toBe(false);
    expect(isScroll(row, far * 0.64, -far * 0.77)).toBe(true);
    expect(isScroll(row, -far * 0.64, far * 0.77)).toBe(true);
  }
  // Too short to tell, and one whose start was never seen.
  expect(isScroll(row, 0, 8)).toBe(false);
  expect(isScroll(noTrack(), 300, 300)).toBe(false);
});
