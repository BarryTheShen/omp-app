// A chat's helpers in the Qt app (`qml/vendor/helpers.mjs`): the web's own rules, as they are now.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { HELPERS, helpersCode } from "./helpers-qt";
import { byNumbers } from "./lacking";

test("it is made of the files as they are (`bun tools/helpers-qt.ts`)", async () => {
  expect(readFileSync(HELPERS, "utf8")).toBe(await helpersCode());
});

test("ids stand in the order the web gives them", () => {
  const ids = [
    "Reader10",
    "reader2",
    "Zoo",
    "Ant",
    "Reader2.Scan",
    "Bee",
    "Reader2.Scan2",
    "7Up",
    "12Up",
  ];
  const sorted = [...ids].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  expect([...ids].sort(byNumbers)).toEqual(sorted);
});
