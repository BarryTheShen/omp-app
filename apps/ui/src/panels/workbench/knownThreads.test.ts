import type { WorkThreadList } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { keepSameSet } from "../../same";
import { threadIdsOf } from "./knownThreads";

const list = (words: string): WorkThreadList =>
  ({
    threads: [{ id: "t1", last: { type: "note", text: words, at: 1 } }, { id: "t2" }],
    left: [{ owner: null, ids: ["old1"] }],
    mainChat: null,
  }) as unknown as WorkThreadList;

test("what an agent writes in a thread leaves the ids the texts look for the very same set", () => {
  const before = threadIdsOf(list("Reading"));
  expect(before).toEqual(new Set(["t1", "t2", "old1"]));
  expect(keepSameSet(before, threadIdsOf(list("Reading the tests")))).toBe(before);
});
