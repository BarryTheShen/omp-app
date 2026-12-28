// Whose word counts, in the Qt app (`qml/vendor/authority.mjs`): the web's own words and rules, as they are now.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as web from "../../ui/src/panels/workbench/quotes";
import { linesFrom, listProblem } from "../../ui/src/settings/useYourYes";
import * as qt from "../qml/vendor/authority.mjs";
import { AUTHORITY, authorityCode } from "./authority-qt";

test("it is made of the files as they are (`bun tools/authority-qt.ts`)", () => {
  expect(readFileSync(AUTHORITY, "utf8")).toBe(authorityCode());
});

test("a quote's head has the web's words and time, morning, noon and midnight", () => {
  for (const [hour, minute] of [
    [0, 0],
    [9, 5],
    [12, 30],
    [19, 2],
  ]) {
    const quote = {
      title: "Broadcasts",
      at: new Date(2026, 11, 6, hour, minute).getTime(),
      question: "Who?",
      later: "e9",
      words: null,
    };
    expect(qt.quoteHead(quote)).toBe(web.quoteHead(quote));
    expect(qt.quoteWords(quote)).toBe(web.quoteWords(quote));
  }
});

test("a list's lines and what is wrong with them are the web's", () => {
  for (const text of ["", " Pay \n\n  Send\n", "x".repeat(201), "a\n".repeat(21)]) {
    const lines = linesFrom(text);
    expect(qt.linesFrom(text)).toEqual(lines);
    expect(qt.listProblem(lines)).toBe(listProblem(lines));
  }
});
