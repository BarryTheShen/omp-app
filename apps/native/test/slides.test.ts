import { describe, expect, test } from "bun:test";
import {
  type FrameMove,
  mostOf,
  panelRoom,
  STILL,
  UNSEEN,
  watchBox,
  watchMove,
} from "../src/slides";

const still: FrameMove = { dx: 0, dy: 0, dw: 0, dh: 0 };
const REST = Array.from({ length: 20 }, () => still);
const sideways = (...steps: number[]): FrameMove[] => steps.map((dx) => ({ ...still, dx }));
const upward = (...steps: number[]): FrameMove[] => steps.map((dy) => ({ ...still, dy: -dy }));

test("a jump is told with the way it went", () => {
  expect(mostOf({ ...still, dx: -30, dy: 76 })).toEqual({ way: "down", px: 76 });
  expect(mostOf({ ...still, dy: -76 })).toEqual({ way: "up", px: 76 });
  expect(mostOf({ ...still, dx: -80, dy: 76 })).toEqual({ way: "to the side", px: 80 });
  expect(mostOf({ dx: 2, dy: 0, dw: 149, dh: 0 })).toEqual({ way: "its width", px: 149 });
  expect(mostOf({ dx: 0, dy: -40, dw: 0, dh: 46 })).toEqual({ way: "its height", px: 46 });
});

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

/** A box in one frame: where its bottom edge is, the room under it, and the keyboard where that is not the room itself. */
type Frame = readonly [bottom: number, under: number, keyboard?: number];

/** What is told of a box over these frames; `moving`: the keyboard goes as it is first seen. */
function boxJumps(frames: readonly Frame[], moving = false): number[] {
  let watch = UNSEEN;
  const told: number[] = [];
  for (const [bottom, under, keyboard = under] of frames) {
    const seen = watchBox(watch, { bottom, under, keyboard, moving }, 12);
    watch = seen.watch;
    if (seen.jump !== null) told.push(seen.jump);
  }
  return told;
}

const SCREEN = 852;
const HOME = 34;
/** The keyboard's height frame by frame as it comes up on an iPhone. */
const RISING = [0, 15, 27, 34, 46, 60, 78, 98, 130, 171, 208, 240, 268, 290, 306, 318, 326, 328];
const resting = (at: number, frames = 20): number[] => Array.from({ length: frames }, () => at);
/** A box on what is under it, the home indicator or the keyboard, `late` frames behind it. */
const standing = (keyboard: readonly number[], late = 0): [number, number][] =>
  keyboard.map((height, at) => [
    SCREEN - Math.max(HOME, keyboard[Math.max(0, at - late)] ?? 0),
    Math.max(HOME, height),
  ]);

describe("a message box that jumps", () => {
  test("standing on the keyboard as it comes and goes is none, a few frames behind it neither", () => {
    const falling = RISING.toReversed();
    const all = [...resting(0), ...RISING, ...resting(328), ...falling, ...resting(0)];
    for (const late of [0, 1, 2, 3]) expect(boxJumps(standing(all, late))).toEqual([]);
  });

  test("coming in over a keyboard that goes is none, a few frames behind it neither; moving by itself after that is told", () => {
    // A panel over its tabs: the room under its box is all taken while the keyboard still has 83 pt to go.
    const over = 83;
    const keyboard = [...RISING.map((height) => 328 - height), ...resting(0)];
    const at = (frame: number): number => Math.max((keyboard[Math.max(0, frame)] ?? 0) - over, 0);
    for (const late of [0, 1, 2, 3])
      for (let from = 1; from < RISING.length - 1; from++) {
        const seen = keyboard
          .map((height, frame): Frame => [SCREEN - over - at(frame - late), at(frame), height])
          .slice(from);
        expect(boxJumps(seen, true)).toEqual([]);
        const higher = seen
          .slice(-15)
          .map(([bottom, under, now]): Frame => [bottom - 49, under, now]);
        expect(boxJumps([...seen, ...higher], true)).toEqual([-49]);
      }
  });

  test("moving by itself while the keyboard rests is told once, with how far", () => {
    const rest = standing(resting(328));
    const higher = rest.map(([bottom, under]): [number, number] => [bottom - 34, under]);
    expect(boxJumps([...rest, ...higher, ...higher])).toEqual([-34]);
  });

  test("left behind by the whole keyboard, then put right in one frame, is told", () => {
    const behind = [...resting(0), ...RISING].map((height, at): [number, number] => [
      SCREEN - HOME,
      Math.max(HOME, at < 20 ? 0 : height),
    ]);
    expect(boxJumps([...behind, ...standing(resting(328))])).toEqual([294]);
  });

  test("gliding a little each frame is none", () => {
    const glide = Array.from({ length: 30 }, (_, at): [number, number] => [800 - at * 4, HOME]);
    expect(boxJumps([...glide, ...glide.slice(-1), ...glide.slice(-1)])).toEqual([]);
  });
});

describe("a panel in the keyboard's place", () => {
  /** The room under a box (`useKeyboardRoom`), in a view that ends `below` above the window's bottom edge. */
  const under = (keyboard: number, below: number): number =>
    Math.max(keyboard - below, 0) + Math.max(HOME - below - keyboard, 0);

  test("the box stays where it is as the keyboard goes for a panel and comes back, over a tab bar too", () => {
    for (const below of [0, HOME, 84])
      for (const now of RISING)
        expect(under(now, below) + panelRoom({ full: 328, now }, HOME, below, 1)).toBe(328 - below);
  });

  test("with no keyboard it opens from nothing, and a keyboard all the way up leaves it no room", () => {
    for (const below of [0, 84]) {
      expect(panelRoom({ full: 328, now: 0 }, HOME, below, 0)).toBe(0);
      expect(panelRoom({ full: 328, now: 328 }, HOME, below, 1)).toBe(0);
    }
  });
});
