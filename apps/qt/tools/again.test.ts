// Which calls the Qt app makes again by itself after a lost link (`core/src/again.rs`), held to the pages' list.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CALLS_BY_TRIES } from "../../../packages/contracts/src/ports/again";

/** What pairing by a shown code asks, which a server without `host.shown-codes` and `host.asked-from` is never asked. */
const SHOWN_CODES = ["askedFrom", "shownCode", "answerCode", "hideCode"].map(
  (method) => `A0.devices.${method}`,
);
const source = readFileSync(new URL("../core/src/again.rs", import.meta.url), "utf8");

test("the desktop app makes the same calls again as the pages do", () => {
  const from = source.indexOf("const AGAIN");
  const listed = [...source.slice(from, source.indexOf("];", from)).matchAll(/"(\w+\.\w+\.\w+)"/g)];
  expect(listed.map((each) => each[1] ?? "").sort()).toEqual(
    [...new Set([...CALLS_BY_TRIES.again, ...SHOWN_CODES])].sort(),
  );
});
