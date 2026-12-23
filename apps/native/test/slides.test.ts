import { describe, expect, test } from "bun:test";
import { type FrameMove, STILL, watchMove } from "../src/slides";

const still: FrameMove = { dx: 0, dy: 0, dw: 0, dh: 0 };
const REST = Array.from({ length: 20 }, () => still);
const sideways = (...steps: number[]): FrameMove[] => steps.map((dx) => ({ ...still, dx }));
const upward = (...steps: number[]): FrameMove[] => steps.map((dy) => ({ ...still, dy: -dy }));

/** What is told as a jump over these frames, moves over 12 pt being one. */
function jumps(frames: readonly FrameMove[]): FrameMove[] {
  let watch = STILL;
  const told: FrameMove[] = [];
  for (const move of frames) {
    const seen = watchMove(watch, move, 12);
    watch = seen.watch;
    if (seen.jump !== null) told.push(seen.jump);
  }
  return told;
}

describe("a part that jumps, and its screen sliding under it", () => {
  test("a page sliding over the chat is none, its first and its fastest frames neither", () => {
    expect(jumps([...sideways(2, 9, 17, 19, 16, 8, 3, 1), ...REST])).toEqual([]);
    expect(jumps([...sideways(17, 18, 15, 6), ...REST])).toEqual([]);
  });

  test("nor when every other look finds it where it was", () => {
    expect(jumps([...sideways(0, 14, 0, 17, 0, 18, 0, 13, 0, 4), ...REST])).toEqual([]);
  });

  test("one move sideways and then rest is a jump, told once", () => {
    expect(jumps([...sideways(42), ...REST])).toEqual([{ ...still, dx: 42 }]);
    expect(jumps([...sideways(42), ...REST, ...sideways(-42), ...REST])).toHaveLength(2);
  });

  test("the message box rising with the keyboard is none; one that hops up is, and one that hops up and back is two", () => {
    expect(jumps([...upward(4, 13, 17, 19, 18, 17, 15, 9, 2), ...REST])).toEqual([]);
    expect(jumps([...upward(20), ...REST])).toEqual([{ ...still, dy: -20 }]);
    expect(jumps([...upward(20, -20), ...REST])).toHaveLength(2);
  });

  test("a part that changes size is a jump, during a slide too", () => {
    const grows = { ...still, dx: 16, dw: 42 };
    expect(jumps([...sideways(3, 14), grows, ...sideways(12), ...REST])).toEqual([grows]);
    expect(jumps([{ ...still, dh: 5 }])).toEqual([]);
  });
});
