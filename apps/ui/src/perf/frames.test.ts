import { describe, expect, test } from "vitest";
import {
  biggestJumps,
  biggestRowChange,
  frameStats,
  type RowSize,
  rowBehindJump,
  rowsCameAndWent,
  type ScrollFrame,
  scrollMoves,
} from "./frames";

describe("frameStats", () => {
  test("steady frames: the median and worst are one frame's length, none is long", () => {
    const times = Array.from({ length: 61 }, (_, index) => index * 8.3);
    const stats = frameStats(times);
    expect(stats.frames).toBe(60);
    expect(stats.p50).toBeCloseTo(8.3, 1);
    expect(stats.max).toBeCloseTo(8.3, 1);
    expect(stats.longFrames).toBe(0);
    expect(stats.blockedMs).toBe(0);
  });

  test("a page busy twice: two long frames, in order, and the time beyond a 60 Hz frame they blocked", () => {
    const gaps = [16.7, 16.7, 120, 16.7, 300, 16.7];
    const times = [0];
    for (const gap of gaps) times.push((times.at(-1) ?? 0) + gap);
    const stats = frameStats(times);
    expect(stats.longFrames).toBe(2);
    expect(stats.longGaps).toEqual([120, 300]);
    expect(stats.blockedMs).toBe(Math.round(120 + 300 - 2 * (1000 / 60)));
    expect(stats.max).toBe(300);
    expect(stats.p50).toBeCloseTo(16.7, 1);
  });

  test("the steady mean leaves stalls out, and tells a 16 ms timer from a 60 Hz screen that whole-millisecond times hide", () => {
    // rAF times as WebKitGTK gives them, whole milliseconds: a 16.2 ms timer and a 16.67 ms screen, each with one stall.
    const paced = (step: number) => {
      const times = Array.from({ length: 120 }, (_, index) => Math.round(index * step));
      return [...times, (times.at(-1) ?? 0) + 90];
    };
    const timer = frameStats(paced(16.2));
    const screen = frameStats(paced(1000 / 60));
    expect(timer.p50).toBe(16);
    expect(screen.p50).toBe(17);
    expect(timer.steadyMean).toBeCloseTo(16.2, 1);
    expect(screen.steadyMean).toBeCloseTo(16.67, 1);
  });

  test("no frames, or one, is no statistics", () => {
    expect(frameStats([]).frames).toBe(0);
    expect(frameStats([5]).max).toBe(0);
  });
});

describe("scrollMoves", () => {
  test("a glide: many small moves, no jump", () => {
    const tops = Array.from({ length: 40 }, (_, index) => 1000 - index * 25);
    expect(scrollMoves(tops)).toEqual({ movedPx: 975, maxJumpPx: 25, stillFrames: 0 });
  });

  test("a jump: the largest move between two frames, and the frames that did not move in between", () => {
    const tops = [0, 0, 0, 400, 400, 400, 800, 800];
    expect(scrollMoves(tops)).toEqual({ movedPx: 800, maxJumpPx: 400, stillFrames: 2 });
  });

  test("frames before the first move and after the last are not counted as still", () => {
    expect(scrollMoves([10, 10, 10, 50, 10, 10]).stillFrames).toBe(0);
  });
});

describe("biggestJumps", () => {
  /** Frames from a list of [position, scroll height, on-screen move, the app's writes, the finger on screen]. */
  const frames = (
    rows: readonly (readonly [number, number, number | null, number?, (number | null)?])[],
  ): ScrollFrame[] =>
    rows.map(([top, height, seen, wrote = 0, finger = null]) => ({
      top,
      height,
      seen,
      wrote,
      finger,
    }));

  test("a frame's change sits with that frame's on-screen move and growth, largest first", () => {
    const scrolled = frames([
      [5000, 20000, null],
      [4880, 20000, -120],
      // Older content added above: the position follows it and the screen does not move.
      [16400, 31520, 0],
      // The view jumps: the screen shows it.
      [14000, 31520, -2400],
      [14000, 31520, 0],
    ]);
    expect(biggestJumps(scrolled, 3)).toEqual([
      { frame: 2, movedPx: 11520, seenPx: 0, grewPx: 11520, wrotePx: 0, fingerPx: null },
      { frame: 3, movedPx: -2400, seenPx: -2400, grewPx: 0, wrotePx: 0, fingerPx: null },
      { frame: 1, movedPx: -120, seenPx: -120, grewPx: 0, wrotePx: 0, fingerPx: null },
    ]);
  });

  test("frames that did not move are no jumps, and at most `count` are kept", () => {
    const scrolled = frames([
      [0, 1000, null],
      [0, 1000, 0],
      [40, 1000, 40],
      [100, 1000, null],
      [130, 1000, 30],
    ]);
    expect(biggestJumps(scrolled, 2)).toEqual([
      { frame: 3, movedPx: 60, seenPx: null, grewPx: 0, wrotePx: 0, fingerPx: null },
      { frame: 2, movedPx: 40, seenPx: 40, grewPx: 0, wrotePx: 0, fingerPx: null },
    ]);
  });

  test("a jump down against a finger pulling up is told apart by what the app wrote in its frame", () => {
    const scrolled = frames([
      [9000, 40000, null, 0, 300],
      // The finger pulls the view up the chat.
      [8800, 40000, -200, 0, 500],
      // The app wrote 276 px down while the finger still pulled up.
      [9076, 40000, 276, 276, 520],
      // The finger lifts; the position jumps 261 px down with no write: the browser moved it.
      [9337, 40000, 261, 0, null],
    ]);
    expect(biggestJumps(scrolled, 3)).toEqual([
      { frame: 2, movedPx: 276, seenPx: 276, grewPx: 0, wrotePx: 276, fingerPx: 20 },
      { frame: 3, movedPx: 261, seenPx: 261, grewPx: 0, wrotePx: 0, fingerPx: null },
      { frame: 1, movedPx: -200, seenPx: -200, grewPx: 0, wrotePx: 0, fingerPx: 200 },
    ]);
  });

  test("a jump the app wrote names the writer, which tells a row's correction from the spare room's change at rest", () => {
    const scrolled: ScrollFrame[] = [
      { top: 9000, height: 40000, seen: null, wrote: 0, finger: null },
      { top: 9600, height: 40000, seen: 600, wrote: 600, wroteBy: "spare", finger: null },
      { top: 9600, height: 40000, seen: 0, wrote: 0, finger: null },
      { top: 9900, height: 40300, seen: 0, wrote: 300, wroteBy: "adjust", finger: null },
    ];
    expect(biggestJumps(scrolled, 2)).toEqual([
      {
        frame: 1,
        movedPx: 600,
        seenPx: 600,
        grewPx: 0,
        wrotePx: 600,
        wroteBy: "spare",
        fingerPx: null,
      },
      {
        frame: 3,
        movedPx: 300,
        seenPx: 0,
        grewPx: 300,
        wrotePx: 300,
        wroteBy: "adjust",
        fingerPx: null,
      },
    ]);
  });
});

describe("biggestRowChange", () => {
  const sizes = (rows: Record<string, readonly [number, string, number]>): Map<string, RowSize> =>
    new Map(
      Object.entries(rows).map(([key, [height, kind, index]]) => [key, { height, kind, index }]),
    );

  test("names the row that changed most, by kind and place; a row in one frame only is not a change", () => {
    const before = sizes({ a: [100, "assistant", 4], b: [50, "tool", 5], c: [80, "user", 6] });
    const after = sizes({
      a: [130, "assistant", 4],
      b: [185, "tool", 5],
      c: [80, "user", 6],
      d: [900, "assistant", 7],
    });
    expect(biggestRowChange(before, after)).toEqual({ kind: "tool", index: 5, changePx: 135 });
  });

  test("a shrink is negative, and no change at all is none", () => {
    const before = sizes({ a: [300, "thinking", 2], b: [40, "working", 3] });
    expect(
      biggestRowChange(before, sizes({ a: [140, "thinking", 2], b: [40, "working", 3] })),
    ).toEqual({
      kind: "thinking",
      index: 2,
      changePx: -160,
    });
    expect(biggestRowChange(before, before)).toBeNull();
  });
});

describe("rowBehindJump", () => {
  const row = (height: number): Map<string, RowSize> =>
    new Map([
      ["a", { height: 80, kind: "user", index: 8 }],
      ["b", { height, kind: "tool", index: 9 }],
    ]);
  const jump = (frame: number, grewPx: number) => ({
    frame,
    movedPx: grewPx,
    seenPx: grewPx,
    grewPx,
    wrotePx: 0,
    fingerPx: null,
  });

  test("a row that changes in the jump's own frame", () => {
    expect(rowBehindJump([row(100), row(100), row(240)], jump(2, 140))).toEqual({
      kind: "tool",
      index: 9,
      changePx: 140,
      lag: 0,
    });
  });

  test("a one-frame flicker the list follows a frame late: the change that matches the content's growth", () => {
    // The row grows in frame 1 and is back in frame 2; the list's height, and the position, follow in frame 2.
    expect(rowBehindJump([row(100), row(240), row(100)], jump(2, 140))).toEqual({
      kind: "tool",
      index: 9,
      changePx: 140,
      lag: 1,
    });
  });

  test("no drawn row changed: none", () => {
    expect(rowBehindJump([row(100), row(100), row(100)], jump(2, 300))).toBeNull();
  });
});

describe("rowsCameAndWent", () => {
  const frame = (rows: Record<string, readonly [number, string, number]>): Map<string, RowSize> =>
    new Map(
      Object.entries(rows).map(([key, [height, kind, index]]) => [key, { height, kind, index }]),
    );

  test("a row swapped at the chat's end, while another left the top of the drawn window: the ones at the end", () => {
    const before = frame({ top: [80, "entry", 3], a: [60, "entry", 4], live: [107, "stream", 5] });
    const after = frame({ a: [60, "entry", 4], saved: [99, "entry", 5], next: [40, "working", 6] });
    expect(rowsCameAndWent([before, after], 1)).toEqual({
      came: { height: 40, kind: "working", index: 6, fromLast: 0 },
      went: { height: 107, kind: "stream", index: 5, fromLast: 0 },
    });
  });

  test("the same rows in both frames: none came or went", () => {
    const both = frame({ a: [60, "entry", 4], b: [90, "entry", 5] });
    expect(rowsCameAndWent([both, both], 1)).toEqual({ came: null, went: null });
    expect(rowsCameAndWent([both], 0)).toEqual({ came: null, went: null });
  });
});
