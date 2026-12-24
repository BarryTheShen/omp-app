import { describe, expect, test } from "bun:test";
import { STEADY, swingOn } from "../src/swing";

/** What is told over these places of a list, one each frame. */
function told(places: readonly number[], frameMs = 16): number[] {
  let swing = STEADY;
  const flung: number[] = [];
  for (const [frame, y] of places.entries()) {
    const seen = swingOn(swing, y, frame * frameMs);
    swing = seen.swing;
    if (seen.flung !== null) flung.push(seen.flung);
  }
  return flung;
}

describe("text flung back and forth", () => {
  test("a list put back to its end at every other frame under a finger is told, with how far", () => {
    const fought = Array.from({ length: 60 }, (_, frame) => (frame % 2 === 0 ? 900 : 900 - frame));
    expect(told(fought).length).toBeGreaterThan(0);
    expect(Math.max(...told(fought))).toBeLessThanOrEqual(60);
  });

  test("a finger that goes down and up, a flick with its bounce at the end, and a list at rest are not", () => {
    const wave = Array.from({ length: 240 }, (_, frame) => 500 + 200 * Math.sin(frame / 12));
    const flick = [0, 80, 150, 210, 260, 300, 330, 338, 334, 330, 330, 330];
    const rest = Array.from({ length: 120 }, (_, frame) => 330 + (frame % 2));
    expect(told([...wave, ...flick, ...rest])).toEqual([]);
  });
});
