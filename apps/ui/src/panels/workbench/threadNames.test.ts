import type { WorkThreadList } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { keepSameMap } from "../../same";
import { threadNamesOf } from "./threadNames";

const list = (words: string, names?: Record<string, string>): WorkThreadList =>
  ({
    threads: [
      { id: "t1", title: "The disk", last: { type: "note", text: words, at: 1 } },
      { id: "t2", title: "Backups" },
    ],
    left: [{ owner: null, ids: ["old1"] }],
    mainChat: null,
    ...(names === undefined ? {} : { names }),
  }) as unknown as WorkThreadList;

test("every thread has its name; one closed long ago has none from an older server", () => {
  expect([...threadNamesOf(list("Reading"))]).toEqual([
    ["old1", null],
    ["t1", "The disk"],
    ["t2", "Backups"],
  ]);
  expect(threadNamesOf(list("Reading", { old1: "An old one" })).get("old1")).toBe("An old one");
});

test("what an agent writes in a thread leaves the names the texts look for the very same map", () => {
  const before = threadNamesOf(list("Reading"));
  expect(keepSameMap(before, threadNamesOf(list("Reading the tests")))).toBe(before);
});
