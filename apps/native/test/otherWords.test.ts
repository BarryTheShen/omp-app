/** Which texts are another's, so that a row used again draws them in a view of its own. */
import { expect, test } from "bun:test";
import { otherWords } from "../src/otherWords";

test("a reply keeps its view while it grows and as it ends; another message's words get a new one", () => {
  expect(otherWords("The parser", "The parser reads the")).toBe(false);
  expect(otherWords("The parser reads the file.\n", "The parser reads the file.")).toBe(false);
  expect(otherWords("", "The parser")).toBe(false);

  expect(otherWords("A word at 33", "A word at 344")).toBe(true);
  expect(otherWords("The parser reads the file.", "The tests pass.")).toBe(true);
});
