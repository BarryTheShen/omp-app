import { expect, test } from "vitest";
import { longLength, shortLength } from "./lengths";

const MINUTE = 60_000;
const all = [59_000, 39 * MINUTE, 60 * MINUTE, 65 * MINUTE, 27 * 60 * MINUTE, 48 * 60 * MINUTE];

test("a length is short in a row and long in a sentence", () => {
  expect(all.map(shortLength)).toEqual(["<1m", "39m", "1h", "1h 5m", "1d 3h", "2d"]);
  expect(all.map(longLength)).toEqual([
    "less than a minute",
    "39 min",
    "1 h",
    "1 h 5 min",
    "1 d 3 h",
    "2 d",
  ]);
});
