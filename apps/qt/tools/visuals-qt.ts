// The figures' core for the Qt app: `qml/vendor/visuals.mjs`, made from `packages/visuals` (the web and the phone app
// use the same code), so the Qt app reads a reply's figures, charts and cards as they do. Qt's JavaScript has
// ECMAScript 2016 and a few later parts: the sources are lowered to ES2017 and the later built-ins they call get small
// polyfills, as `marked-qt.ts` does for the Markdown parser.
// Run again after packages/visuals changes: `bun tools/visuals-qt.ts` (needs `bun install` in the repository's root).
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = join(import.meta.dir, "../../..");
const work = mkdtempSync(join(tmpdir(), "visuals-qt-"));
try {
	cpSync(join(ROOT, "packages/visuals/src"), join(work, "src"), { recursive: true });
	const sources = readdirSync(join(work, "src")).map((name) => join(work, "src", name));
	const tsc = join(ROOT, "node_modules/typescript/bin/tsc");
	const lowered = Bun.spawnSync(
		["bun", tsc, "--target", "ES2017", "--lib", "ES2022,DOM", "--module", "ESNext", "--moduleResolution", "bundler",
			"--skipLibCheck", "--noCheck", "--outDir", join(work, "out"), ...sources],
		{ stdout: "inherit", stderr: "inherit" },
	);
	if (lowered.exitCode !== 0) throw new Error("tsc failed");
	const built = await Bun.build({ entrypoints: [join(work, "out/index.js")], target: "browser", format: "esm" });
	if (!built.success) throw new Error(built.logs.join("\n"));
	// Without bun's lines naming each source: they name the folder it was built in.
	const code = (await built.outputs[0].text()).replace(/^\/\/ \S*\/out\/\S+\.js\n/gm, "");
	if (/\\p\{/.test(code)) throw new Error("a Unicode property escape is in the build: Qt's engine reads none");
	if (/\bWeak(Map|Set)\b/.test(code)) throw new Error("WeakMap/WeakSet in the build: Qt's compiled JavaScript crashed in them");
	const polyfills = `// Made by tools/visuals-qt.ts from packages/visuals: do not edit.
// Qt's JavaScript lacks these later built-ins, which the sources call.
const define = (proto, name, value) => { if (!proto[name]) Object.defineProperty(proto, name, { value, writable: true, configurable: true }); };
define(String.prototype, "replaceAll", function (a, b) { return typeof a === "string" ? this.split(a).join(b) : this.replace(a, b); });
define(String.prototype, "trimStart", function () { return this.replace(/^\\s+/, ""); });
define(String.prototype, "trimEnd", function () { return this.replace(/\\s+$/, ""); });
define(Array.prototype, "flatMap", function (f) { const out = []; for (let i = 0; i < this.length; i++) { const v = f(this[i], i, this); if (Array.isArray(v)) out.push(...v); else out.push(v); } return out; });
define(Array.prototype, "at", function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; });
if (!Object.hasOwn) Object.hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
`;
	const out = join(import.meta.dir, "../qml/vendor/visuals.mjs");
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, polyfills + code);
	console.log(`${out}: ${readFileSync(out).length} bytes`);

	// The card engine's scripts (`core/src/cards.rs`), run by QuickJS, which has the language the sources are written in:
	// the web's runtime as it is (`CARD_RUNTIME`, with the compile options it is given), and sucrase, the compiler the
	// web uses, bundled whole.
	const { CARD_COMPILE, CARD_RUNTIME } = await import(join(ROOT, "packages/visuals/src/card.ts"));
	const cards = join(import.meta.dir, "../core/src/cards");
	mkdirSync(cards, { recursive: true });
	writeFileSync(
		join(cards, "runtime.js"),
		`// Made by apps/qt/tools/visuals-qt.ts from packages/visuals (card.ts): do not edit.\nglobalThis.__compile = ${JSON.stringify(CARD_COMPILE)};\n${CARD_RUNTIME}`,
	);
	// The entry sits in apps/ui, whose node_modules hold sucrase, for the time of the build.
	const entry = join(ROOT, "apps/ui/.visuals-qt-sucrase.js");
	writeFileSync(entry, 'import { transform } from "sucrase";\nglobalThis.__sucrase = transform;\n');
	let sucrase: Awaited<ReturnType<typeof Bun.build>>;
	try {
		sucrase = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", minify: true });
	} finally {
		rmSync(entry, { force: true });
	}
	if (!sucrase.success) throw new Error(sucrase.logs.join("\n"));
	writeFileSync(
		join(cards, "sucrase.js"),
		`// Made by apps/qt/tools/visuals-qt.ts from sucrase (the web's card compiler): do not edit.\n${await sucrase.outputs[0].text()}`,
	);
	console.log(`${cards}: runtime.js, sucrase.js`);
} finally {
	rmSync(work, { recursive: true, force: true });
}
