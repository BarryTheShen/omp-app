/** A recording's words, put into the box at the caret. */
import { describe, expect, test } from "bun:test";
import { spokenAt } from "../src/spoken";

describe("a recording's words in the box", () => {
  test("go in at the caret with a space where they touch words, the caret after them", () => {
    expect(spokenAt("", 0, " hello there ")).toEqual({ text: "hello there", caret: 11 });
    expect(spokenAt("ask", 3, "about it")).toEqual({ text: "ask about it", caret: 12 });
    expect(spokenAt("ask  later", 4, "about it")).toEqual({
      text: "ask about it later",
      caret: 12,
    });
    expect(spokenAt("asklater", 3, "about")).toEqual({ text: "ask about later", caret: 9 });
  });

  test("nothing said leaves the box as it was; a caret past the end counts as the end", () => {
    expect(spokenAt("keep", 2, "  ")).toEqual({ text: "keep", caret: 2 });
    expect(spokenAt("end", 99, "more")).toEqual({ text: "end more", caret: 8 });
  });
});
