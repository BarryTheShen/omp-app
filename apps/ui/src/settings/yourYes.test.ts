import { expect, test } from "vitest";
import { linesFrom, listProblem } from "./YourYesSection";

test("each line with words is one of the list", () => {
  expect(linesFrom("Money \n\n  Mails to my professors\n")).toEqual([
    "Money",
    "Mails to my professors",
  ]);
  expect(linesFrom(" \n")).toEqual([]);
});

test("a list the server would refuse says why", () => {
  expect(listProblem(Array.from({ length: 21 }, () => "Money"))).toBe("At most 20 lines.");
  expect(listProblem(["Money", "x".repeat(201)])).toContain("is longer than 200 letters.");
  expect(listProblem(Array.from({ length: 20 }, () => "x".repeat(200)))).toBeNull();
});
