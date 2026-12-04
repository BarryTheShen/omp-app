// Compare's changed lines (`qml/merge.mjs`): what each side of the merge marks.
import { describe, expect, test } from "bun:test";
import { changedLines } from "../qml/merge.mjs";

describe("the lines Compare marks on each side", () => {
  test("the same text has none", () => {
    expect(changedLines("a\nb\nc", "a\nb\nc")).toEqual({ left: [], right: [] });
  });

  test("a line changed in the middle is marked on both sides", () => {
    expect(changedLines("a\nb\nc", "a\nB\nc")).toEqual({ left: [1], right: [1] });
  });

  test("a line added or taken out is marked on its side only", () => {
    expect(changedLines("a\nc", "a\nb\nc")).toEqual({ left: [], right: [1] });
    expect(changedLines("a\nb\nc", "a\nc")).toEqual({ left: [1], right: [] });
  });

  test("lines moved past each other: the longest common run stays unmarked", () => {
    expect(changedLines("one\ntwo\nthree\nfour", "two\nthree\nfour\none")).toEqual({ left: [0], right: [3] });
  });

  test("an empty side marks the whole other side", () => {
    expect(changedLines("", "x\ny")).toEqual({ left: [0], right: [0, 1] });
  });

  test("a middle too large to match is marked whole, its same start and end not", () => {
    const many = (tag: string) => Array.from({ length: 2500 }, (_, n) => `${tag}${n}`).join("\n");
    const changed = changedLines(`top\n${many("x")}\nend`, `top\n${many("y")}\nend`);
    expect(changed.left.length).toBe(2500);
    expect(changed.left[0]).toBe(1);
    expect(changed.right[2499]).toBe(2500);
  });
});
