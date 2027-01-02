import type { FileSearchCandidate } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { foundElsewhere } from "./findFiles";

const at = (path: string): FileSearchCandidate => ({
  path: path as FileSearchCandidate["path"],
  kind: "file",
  score: 1,
});

test("a name in the folder on screen is not listed a second time among those found elsewhere", () => {
  const found = [at("plan.md"), at("notes/plan.md"), at("notes/old/plan.md")];
  const paths = (dir: string) => foundElsewhere(found, dir).map((each) => each.path);
  expect(paths("")).toEqual(["notes/plan.md", "notes/old/plan.md"]);
  expect(paths("notes")).toEqual(["plan.md", "notes/old/plan.md"]);
});
