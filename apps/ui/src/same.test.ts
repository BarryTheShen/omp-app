import { expect, test } from "vitest";
import { keepSameList, keepSameMap, keepSameSet } from "./same";

test("a new set, map or list of the same content is the one there was", () => {
  const ids = new Set(["a", "b"]);
  expect(keepSameSet(ids, new Set(["b", "a"]))).toBe(ids);
  expect(keepSameSet(ids, new Set(["a", "c"]))).toEqual(new Set(["a", "c"]));
  expect(keepSameSet(ids, new Set(["a"]))).toEqual(new Set(["a"]));
  const names = new Map([["a", "One"]]);
  expect(keepSameMap(names, new Map([["a", "One"]]))).toBe(names);
  expect(keepSameMap(names, new Map([["a", "Two"]]))).toEqual(new Map([["a", "Two"]]));
  expect(keepSameMap(names, new Map([["b", "One"]]))).toEqual(new Map([["b", "One"]]));
  const rows = [{ id: "a", title: "One" }];
  expect(keepSameList(rows, [{ id: "a", title: "One" }])).toBe(rows);
  expect(keepSameList(rows, [{ id: "a", title: "Two" }])).toEqual([{ id: "a", title: "Two" }]);
});
