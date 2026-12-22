import { describe, expect, test } from "bun:test";
import { isSlide } from "../src/slides";

const still = { dx: 0, dy: 0, dw: 0, dh: 0 };

describe("isSlide", () => {
  test("a drawer opening is a slide from its second frame", () => {
    expect(isSlide({ ...still, dx: 2 }, 0)).toBe(false);
    expect(isSlide({ ...still, dx: 16 }, 2)).toBe(true);
    expect(isSlide({ ...still, dx: -17 }, -16)).toBe(true);
  });

  test("a part that jumps sideways in one frame is not", () => {
    expect(isSlide({ ...still, dx: 42 }, 0)).toBe(false);
  });

  test("a part that changes size or height during a slide still is a jump", () => {
    expect(isSlide({ ...still, dx: 16, dw: 42 }, 16)).toBe(false);
    expect(isSlide({ ...still, dx: 16, dy: 20 }, 16)).toBe(false);
  });
});
