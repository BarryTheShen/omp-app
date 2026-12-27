// omp's settings that are tables read, show and save as the web's (`apps/ui/src/settings/tables.ts`).

import { expect, test } from "bun:test";
import data from "../../ui/src/settings/omp-settings.json";
import * as web from "../../ui/src/settings/tables";
import * as qt from "../qml/tables.mjs";

const keys = data.settings.map((each) => each.key).filter((key) => web.tableOf(key) !== undefined);

test("the same settings are tables, with the same words and choices", () => {
  expect(keys.length).toBeGreaterThan(5);
  for (const { key } of data.settings) expect(qt.tableOf(key)).toEqual(web.tableOf(key) as never);
  expect(qt.tableOf("bash.patterns")).toEqual(web.tableOf("bash.patterns") as never);
});

test("a value has the web's rows, or none when they cannot show it, and rows save the web's value or words", () => {
  const values: unknown[] = [
    undefined,
    null,
    "text",
    {},
    { default: [], "a/b": ["c/d", "e/f:low"] },
    { bash: "prompt", edit: "deny" },
    { bash: "sometimes" },
    { task: true, scout: false, other: "a/b" },
    { task: 90_000, scout: "80%" },
    { default: [{ model: "a" }] },
    [
      { match: "git *", approval: "allow" },
      { match: "git *", approval: "deny" },
    ],
    [{ match: "a", approval: "allow", note: "x" }],
  ];
  const typed = [
    [],
    [{ name: "", text: "a/b\n" }],
    [{ name: "default", text: " a/b \n\n c/d " }],
    [{ name: "one", text: "a/b" }],
    [
      { name: "bash", text: "allow" },
      { name: " bash ", text: "deny" },
    ],
    ...["", "0", "two", "1.5", "4"].map((text) => [{ name: "openai", text }]),
  ];
  for (const key of [...keys, "bash.patterns"]) {
    const [mine, theirs] = [qt.tableOf(key), web.tableOf(key) as web.Table];
    for (const value of values) {
      const rows = web.rowsOf(theirs, value);
      expect(qt.rowsOf(mine, value)).toEqual(rows as never);
      if (rows !== null)
        expect(qt.tableValue(mine, rows)).toEqual(web.tableValue(theirs, rows) as never);
    }
    for (const rows of [...typed, [web.newRow(theirs)]])
      expect(qt.tableValue(mine, rows)).toEqual(web.tableValue(theirs, rows) as never);
    expect(qt.newRow(mine)).toEqual(web.newRow(theirs) as never);
  }
});
