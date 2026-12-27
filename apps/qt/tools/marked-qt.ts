// The web transcript's Markdown parser for the Qt app: `qml/vendor/marked.mjs`, made from the same sources the web's
// `Markdown.tsx` uses (`@oh-my-pi/pi-utils/marked` and its `math-delimiters`), so both read a reply into the same
// blocks. Qt's JavaScript has ECMAScript 2016 and a few later parts: the sources are lowered to ES2017 (no private
// fields, no object spread, no `?.`/`??`) and the few later built-ins they call get small polyfills.
// Run again after @oh-my-pi/pi-utils changes: `bun tools/marked-qt.ts` (needs `bun install` in the repository's root).
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const utils = dirname(require.resolve("@oh-my-pi/pi-utils/package.json", { paths: [join(ROOT, "apps/ui")] }));
const work = mkdtempSync(join(tmpdir(), "marked-qt-"));
try {
	cpSync(join(utils, "src/marked"), join(work, "marked"), { recursive: true });
	for (const beside of ["math-delimiters.ts", "ansi-escape.ts"]) cpSync(join(utils, "src", beside), join(work, beside));
	const sources = [
		...readdirSync(join(work, "marked")).map((name) => join(work, "marked", name)),
		join(work, "math-delimiters.ts"),
		join(work, "ansi-escape.ts"),
	];
	// Private fields and methods (`#name`) become plain ones (`__p_name`): lowered for ES2017 they are WeakMaps and
	// WeakSets, and Qt's compiled JavaScript crashed in them (QV4::Value::sameValueZero, in the inline closers' WeakSet,
	// while a chat with many replies opened).
	for (const file of sources) {
		const text = readFileSync(file, "utf8")
			.replace(/\.#([A-Za-z_]\w*)/g, ".__p_$1")
			.replace(/^(\s*(?:static\s+|readonly\s+|async\s+|get\s+|set\s+)*)#([A-Za-z_]\w*)/gm, "$1__p_$2");
		writeFileSync(file, text);
	}
	const tsc = join(ROOT, "node_modules/typescript/bin/tsc");
	const lowered = Bun.spawnSync(
		["bun", tsc, "--target", "ES2017", "--lib", "ES2022,DOM", "--module", "ESNext", "--moduleResolution", "bundler",
			"--skipLibCheck", "--noCheck", "--outDir", join(work, "out"), ...sources],
		{ stdout: "inherit", stderr: "inherit" },
	);
	if (lowered.exitCode !== 0) throw new Error("tsc failed");
	writeFileSync(
		join(work, "entry.js"),
		'export { Marked, Lexer } from "./out/marked/core.js";\nexport { mathBlockInContext, mathSpanInContext, mathStartIndex } from "./out/math-delimiters.js";\n',
	);
	const built = await Bun.build({ entrypoints: [join(work, "entry.js")], target: "browser", format: "esm" });
	if (!built.success) throw new Error(built.logs.join("\n"));
	let code = await built.outputs[0].text();
	const polyfills = `// Made by tools/marked-qt.ts from @oh-my-pi/pi-utils's marked and math-delimiters: do not edit.
// Qt's JavaScript lacks these later built-ins, which the sources call.
const define = (proto, name, value) => { if (!proto[name]) Object.defineProperty(proto, name, { value, writable: true, configurable: true }); };
define(Array.prototype, "at", function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; });
define(String.prototype, "at", function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return i < 0 || i >= this.length ? undefined : this[i]; });
define(Array.prototype, "findLast", function (f) { for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return this[i]; return undefined; });
define(Array.prototype, "findLastIndex", function (f) { for (let i = this.length - 1; i >= 0; i--) if (f(this[i], i, this)) return i; return -1; });
define(String.prototype, "replaceAll", function (a, b) { return typeof a === "string" ? this.split(a).join(b) : this.replace(a, b); });
define(String.prototype, "trimStart", function () { return this.replace(/^\\s+/, ""); });
define(String.prototype, "trimEnd", function () { return this.replace(/\\s+$/, ""); });
let keyedCaches = 0;
class KeyedCache {
	constructor() { this.key = "__cache" + (++keyedCaches); }
	get(owner) { return Object.prototype.hasOwnProperty.call(owner, this.key) ? owner[this.key] : undefined; }
	has(owner) { return Object.prototype.hasOwnProperty.call(owner, this.key); }
	set(owner, value) { Object.defineProperty(owner, this.key, { value: value, writable: true, configurable: true }); return this; }
	delete(owner) { return delete owner[this.key]; }
}
`;
	// Qt's regular expressions read no Unicode property escapes (`/[\p{L}\p{N}]/u` matched nothing there, so `snake_case`
	// came out as emphasis): each set of them becomes the same spelled as ranges of the Basic Multilingual Plane, which is
	// all the emphasis test ever sees (one UTF-16 unit before or after a delimiter), and all but a few old scripts' words.
	const rangesOf = (set: RegExp): string => {
		let ranges = "";
		for (let at = 0; at <= 0xffff; at++) {
			if (!set.test(String.fromCharCode(at))) continue;
			let end = at;
			while (end < 0xffff && set.test(String.fromCharCode(end + 1))) end++;
			const hex = (n: number) => `\\u${n.toString(16).padStart(4, "0")}`;
			ranges += end === at ? hex(at) : `${hex(at)}-${hex(end)}`;
			at = end;
		}
		return ranges;
	};
	// The caches keyed by a parse's context (`new WeakMap`) keep their value on the key itself instead: Qt's WeakMap is
	// where its compiled JavaScript crashed. A key is a parse's own object, gone with the parse.
	code = code.replace(/new WeakMap\b/g, "new KeyedCache");
	if (/\bWeak(Map|Set)\b/.test(code)) throw new Error("WeakMap/WeakSet still in the build (private fields?): update marked-qt.ts");
	const replaced = (from: string, to: string): void => {
		if (!code.includes(from)) throw new Error(`the sources' ${from} is gone: update marked-qt.ts`);
		code = code.split(from).join(to);
	};
	replaced("/[\\p{L}\\p{N}]/u", "LETTER_OR_DIGIT");
	replaced("\\p{Alphabetic}", `[${rangesOf(/\p{Alphabetic}/u)}]`);
	if (/\\p\{/.test(code)) throw new Error("another Unicode property escape is in the build: update marked-qt.ts");
	const letters = `const LETTER_OR_DIGIT = /[${rangesOf(/[\p{L}\p{N}]/u)}]/;\n`;
	const out = join(import.meta.dir, "../qml/vendor/marked.mjs");
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, polyfills + letters + code);
	console.log(`${out}: ${readFileSync(out).length} bytes`);
} finally {
	rmSync(work, { recursive: true, force: true });
}
