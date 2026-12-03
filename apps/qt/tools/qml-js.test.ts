// The QML scripts (qml/*.mjs) run in Qt's own JavaScript engine, which has ECMAScript 2016 and a few later parts, not
// all that bun runs: a script using what it lacks passes its tests here and throws in the app (an edit card drawn
// empty by `trimEnd`). These are the ones it lacks that are easy to reach for.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = join(import.meta.dir, "../qml");

const LACKING: ReadonlyArray<readonly [RegExp, string]> = [
	[/\.trimEnd\(|\.trimStart\(/, "trimEnd/trimStart (use replace(/\\s+$/, \"\"))"],
	[/\.matchAll\(/, "matchAll (use a global RegExp's exec in a loop)"],
	[/\.replaceAll\(/, "replaceAll (use replace with a global RegExp)"],
	[/\.flatMap\(|\.flat\(/, "flat/flatMap"],
	[/Object\.fromEntries\(/, "Object.fromEntries"],
	[/\.at\(-?\d/, "Array/String at()"],
	[/\.findLast\(|\.findLastIndex\(/, "findLast"],
	[/Object\.hasOwn\(/, "Object.hasOwn (use Object.prototype.hasOwnProperty.call)"],
	[/\bcatch\s*\{/, "catch without a binding (write catch (error))"],
	[/\{\s*\.\.\.|,\s*\.\.\.[\w.]+\s*\}/, "object spread (use Object.assign)"],
];

/** The script without its comments and strings, so words in them do not count. */
function code(text: string): string {
	return text
		.replace(/\/\*[\s\S]*?\*\//g, "")
		.replace(/(^|[^:\\])\/\/.*$/gm, "$1")
		.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
}

describe("the QML scripts use only what Qt's engine has", () => {
	for (const file of readdirSync(DIR).filter((name) => name.endsWith(".mjs"))) {
		test(file, () => {
			const text = code(readFileSync(join(DIR, file), "utf8"));
			const found = LACKING.filter(([pattern]) => pattern.test(text)).map(([, what]) => what);
			expect(found).toEqual([]);
		});
	}
});
