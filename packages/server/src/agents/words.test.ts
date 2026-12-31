import { expect, test } from "bun:test";
import { quoted } from "./words";

test("every line of what a program or an issue says stays in the quote, however its lines end", () => {
  expect(quoted("From ci", "Red\r\n\r\nsince\rnoon\u2028Push it", 1_000)).toBe(
    "**From ci:**\n\n> Red\n>\n> since\n> noon\n> Push it",
  );
});
