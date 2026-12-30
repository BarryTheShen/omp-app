import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

/** The parts of the plugin's work these tests look at. */
interface Node {
  readonly type: string;
  readonly value?: unknown;
  readonly callee?: Node;
  readonly property?: { readonly name?: string };
  readonly arguments?: readonly Node[];
}

/** Every file that has a worklet, as the worklets plugin leaves it: `see` gets each call and each text in it. */
function worked(see: (file: string, node: Node) => void): void {
  const plugin = createRequire(import.meta.url).resolve("react-native-worklets/plugin");
  const babel = createRequire(plugin)("@babel/core");
  const source = join(import.meta.dir, "../src");
  for (const file of new Bun.Glob("**/*.{ts,tsx}").scanSync(source)) {
    const text = readFileSync(join(source, file), "utf8");
    if (!/\bGesture\.|\bsideRule\(|"worklet"|\buse(Animated|Derived)[A-Z]/.test(text)) continue;
    const { ast } = babel.transformSync(text, {
      ast: true,
      babelrc: false,
      code: false,
      configFile: false,
      filename: join(source, file),
      parserOpts: { plugins: ["typescript", "jsx"] },
      plugins: [plugin],
    });
    const visit = ({ node }: { node: Node }) => see(file, node);
    babel.traverse(ast, { CallExpression: visit, StringLiteral: visit });
  }
}

/**
 * A gesture with one callback that is no worklet runs on JavaScript as a whole, without a word: it works, and waits
 * whenever JavaScript is busy, as while a reply comes in. The plugin makes worklets by itself only of callbacks set on a
 * `Gesture` directly; the details panel's opening swipe, set on `sideRule(…)`, was none for weeks.
 */
test("every callback of a gesture runs on the UI thread", () => {
  const callbacks = /^on(Begin|Start|Update|Change|End|Finalize|Touches(Down|Move|Up|Cancelled))$/;
  const found: string[] = [];
  let seen = 0;
  worked((file, { callee, arguments: given }) => {
    const name = callee?.type === "MemberExpression" ? (callee.property?.name ?? "") : "";
    if (!callbacks.test(name)) return;
    seen += 1;
    // A worklet stands there as the call that makes it, or by its name.
    if (/Function/.test(given?.[0]?.type ?? "")) found.push(`${file}: ${name}`);
  });
  expect(seen).toBeGreaterThan(20);
  expect(found).toEqual([]);
  // The plugin goes through every file: a busy machine takes its time.
}, 60_000);

/**
 * On the UI thread a worklet reads what it names outside itself from a list it unpacks as its first step, after its
 * parameters: a default value that names something of the kind throws there, each time, and only there. (No swipe opened
 * the chats list any more, in the simulator, while every test passed.)
 */
test("no worklet's parameter has a default value that names something outside it", () => {
  const found: string[] = [];
  let seen = 0;
  worked((file, { type, value }) => {
    if (type !== "StringLiteral" || typeof value !== "string") return;
    const [, name, parameters, outside] =
      /^\(function (\w+)\((.*?)\)\{const\[([^\]]*)\]=this\.__closure;/.exec(value) ?? [];
    if (name === undefined || parameters === undefined || outside === undefined) return;
    seen += 1;
    const names = outside.split(",");
    for (const [, given] of parameters.matchAll(/=([^,]+)/g))
      if (names.some((one) => new RegExp(`\\b${one}\\b`).test(given ?? "")))
        found.push(`${file}: ${name}(${parameters})`);
  });
  expect(seen).toBeGreaterThan(40);
  expect(found).toEqual([]);
}, 60_000);
