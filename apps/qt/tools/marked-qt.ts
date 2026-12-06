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
	cpSync(join(utils, "src/math-delimiters.ts"), join(work, "math-delimiters.ts"));
	const sources = [
		...readdirSync(join(work, "marked")).map((name) => join(work, "marked", name)),
		join(work, "math-delimiters.ts"),
	];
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
	const code = await built.outputs[0].text();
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
`;
	const out = join(import.meta.dir, "../qml/vendor/marked.mjs");
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, polyfills + code);
	console.log(`${out}: ${readFileSync(out).length} bytes`);
} finally {
	rmSync(work, { recursive: true, force: true });
}
