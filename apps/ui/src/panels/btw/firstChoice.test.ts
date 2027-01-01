import { expect, test } from "vitest";
import { firstChoice } from "./firstChoice";

const labels = (...all: string[]) => all.map((label) => ({ label }));

test("the recommended answer is chosen as a question comes, and none in a plan", () => {
  expect(firstChoice({ options: labels("Oak", "Stone"), recommended: 1 })).toEqual(["Stone"]);
  expect(firstChoice({ options: labels("Oak", "Stone") })).toEqual([]);
  const plan = labels("Build it, the small one", "Change it", "Don’t build it");
  expect(firstChoice({ options: plan, recommended: 0 })).toEqual([]);
  expect(firstChoice({ options: labels("Build it", "Later"), recommended: 0 })).toEqual([
    "Build it",
  ]);
});
