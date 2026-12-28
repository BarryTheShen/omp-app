// The app's JavaScript (qml/*.mjs, and what stands in qml/*.qml) runs in Qt's own engine, which has ECMAScript 2016 and a
// few later parts, not all that bun runs: a script using what it lacks passes its tests here and throws in the app (an
// edit card drawn empty by `trimEnd`, a table left out of an ask card by `flatMap`). These are the ones it lacks that are
// easy to reach for, as Qt 6.10.2 and 6.11.2 answered; some regular expressions it takes and never matches.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(import.meta.dir, "../qml");

const LACKING: ReadonlyArray<readonly [RegExp, string]> = [
  [/\.trimEnd\(|\.trimStart\(/, 'trimEnd/trimStart (use replace(/\\s+$/, ""))'],
  [/\.matchAll\(/, "matchAll (use a global RegExp's exec in a loop)"],
  [/\.replaceAll\(/, "replaceAll (use replace with a global RegExp)"],
  [/\.flatMap\(|\.flat\(/, "flat/flatMap"],
  [/Object\.fromEntries\(/, "Object.fromEntries"],
  [/\.at\(-?\d/, "Array/String at()"],
  [/\.findLast\(|\.findLastIndex\(/, "findLast"],
  [/Object\.hasOwn\(/, "Object.hasOwn (use Object.prototype.hasOwnProperty.call)"],
  [/\bcatch\s*\{/, "catch without a binding (write catch (error))"],
  [/\{\s*\.\.\.|,\s*\.\.\.[\w.]+\s*\}/, "object spread (use Object.assign)"],
  [
    /\.toSorted\(|\.toReversed\(|\.toSpliced\(/,
    "toSorted/toReversed/toSpliced (copy with slice() first)",
  ],
  [
    /\bstructuredClone\(|Promise\.allSettled\(|\bObject\.groupBy\(/,
    "structuredClone/allSettled/groupBy",
  ],
  [
    /\bWeak(?:Map|Set|Ref)\b/,
    "a WeakMap/WeakSet (the engine crashes over one whose keys are gone)",
  ],
  [/\?\?=|\|\|=|&&=/, "logical assignment"],
  [/\basync\s+(?:function\b|\()|\bawait\s+[\w(]/, "async/await"],
  [/\(\?<[=!]/, "lookbehind (it never matches)"],
  [/\(\?<[A-Za-z]/, "named groups (use numbers)"],
  [/\\p\{/, "\\p{…} (it never matches: name the ranges, as links.mjs)"],
];

/** The script without its comments and strings, so words in them do not count. */
function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
}

/** The script without its calls of what it puts in itself (`lacking.ts`). */
const filled = (text: string): string =>
  FILLS.reduce((left, [put, call]) => (text.includes(put) ? left.replace(call, "") : left), text);
const FILLS: ReadonlyArray<readonly [string, RegExp]> = [
  ['"flatMap", {', /\.flatMap\(/g],
  ['"fromEntries", {', /Object\.fromEntries\(/g],
  ['"at", {', /\.at\(/g],
];

const FILES = [
  ...readdirSync(DIR).filter((name) => /\.(mjs|qml)$/.test(name)),
  // Made of the web's own code by a tool that lowers its syntax.
  "vendor/round.mjs",
  "vendor/helpers.mjs",
];

describe("the app's scripts use only what Qt's engine has", () => {
  for (const file of FILES) {
    test(file, () => {
      const text = code(filled(readFileSync(join(DIR, file), "utf8")));
      const found = LACKING.filter(([pattern]) => pattern.test(text)).map(([, what]) => what);
      expect(found).toEqual([]);
    });
  }
});
