// The questions that wait, one at a time, for the Qt app: `qml/vendor/round.mjs`, the web's own rules, run and paper
// (`tools/round.ts` says from which files). What those files ask of the web's client, its kept boxes and its clock they get
// from `qml/roundlink.mjs`; their syntax is lowered to what Qt's engine reads, and the built-ins it lacks are put in.
// Run again after those files change: `bun tools/round-qt.ts` (`tools/round.test.ts` says when it was forgotten).
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { FLAT_MAP, FROM_ENTRIES } from "./lacking";

export const ROUND = join(import.meta.dir, "../qml/vendor/round.mjs");
const LINK = "../roundlink.mjs";
/** The modules `roundlink.mjs` stands for; one more that a file comes to need stops the build with its name. */
const LINKED =
  /from "(?:@omp-app\/contracts(?:\/chat-host)?|\.\.\/\.\.\/perf\/sends|\.\/(?:kept|questionClocks|questionTypes))"/g;

// The repository's own TypeScript has no `transpileModule` (from 7 on); the phone app's has.
type TypeScript = typeof import("../../native/node_modules/typescript");
const ts: TypeScript = createRequire(join(import.meta.dir, "../../native/package.json"))(
  "typescript",
);

function lowered(path: string): string {
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2016,
      module: ts.ModuleKind.ESNext,
      verbatimModuleSyntax: true,
    },
  });
  const code = outputText.replace(LINKED, `from "${LINK}"`);
  return /\bsetTimeout\(/.test(code)
    ? `import { clearTimeout, setTimeout } from "${LINK}";\n${code}`
    : code;
}

export async function roundCode(): Promise<string> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "round.ts")],
    target: "browser",
    format: "esm",
    plugins: [
      {
        name: "round for Qt",
        setup(build) {
          build.onResolve({ filter: /roundlink\.mjs$/ }, () => ({ path: LINK, external: true }));
          build.onLoad({ filter: /\.ts$/ }, ({ path }) => ({
            contents: lowered(path),
            loader: "js",
          }));
        },
      },
    ],
  });
  const [output] = built.outputs;
  if (output === undefined) throw new AggregateError(built.logs, "round.ts did not build");
  const code = (await output.text()).replace(/^\s*\/\/ \S+\.ts\n/gm, "");
  return `// Made by apps/qt/tools/round-qt.ts from apps/ui/src/panels/workbench (round.ts, roundRun.ts, keptForms.ts, confetti.ts): do not edit.
${FLAT_MAP}${FROM_ENTRIES}${code}`;
}

if (import.meta.main) {
  writeFileSync(ROUND, await roundCode());
  console.log(ROUND);
}
