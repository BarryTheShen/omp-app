// The web's own code as one script for Qt's engine, for the tools that make one (`round-qt.ts`, `helpers-qt.ts`): bundled
// from an entry, its syntax lowered to what that engine reads.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// The repository's own TypeScript has no `transpileModule` (from 7 on); the phone app's has.
type TypeScript = typeof import("../../native/node_modules/typescript");
const ts: TypeScript = createRequire(join(import.meta.dir, "../../native/package.json"))(
  "typescript",
);

/**
 * A class's `#name` as a property like any other, as `marked-qt.ts` has it. TypeScript keeps such a field in a `WeakMap` by its object, and Qt's
 * engine (6.11) crashes over one once an object in it is gone: its entry stays, and the next look at the map reads it.
 */
const open: import("../../native/node_modules/typescript").TransformerFactory<
  import("../../native/node_modules/typescript").SourceFile
> = (context) => (file) => {
  const visit = (node: import("../../native/node_modules/typescript").Node): typeof node =>
    ts.isPrivateIdentifier(node)
      ? context.factory.createIdentifier(`__p_${node.text.slice(1)}`)
      : ts.visitEachChild(node, visit, context);
  return ts.visitEachChild(file, visit, context);
};

/**
 * The code of `entry` (beside this file). `own` changes a file's code once it is lowered; `outside` stays a module beside
 * the made one.
 */
export async function webCode(
  entry: string,
  own: (code: string) => string,
  outside?: string,
): Promise<string> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, entry)],
    target: "browser",
    format: "esm",
    plugins: [
      {
        name: "the web's code for Qt",
        setup(build) {
          if (outside !== undefined)
            build.onResolve({ filter: /\.mjs$/ }, ({ path }) =>
              path === outside ? { path, external: true } : undefined,
            );
          // A module that needs one more of them (all of React came along so) is told here, with its name.
          build.onLoad({ filter: /[\\/](?:node_modules|packages)[\\/]/ }, ({ path }) => {
            throw new Error(`Qt has no ${path}: the tool has to say what stands for it`);
          });
          build.onLoad({ filter: /\.ts$/ }, ({ path }) => {
            const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
              compilerOptions: {
                target: ts.ScriptTarget.ES2016,
                module: ts.ModuleKind.ESNext,
                verbatimModuleSyntax: true,
              },
              transformers: { before: [open] },
            });
            return { contents: own(outputText), loader: "js" };
          });
        },
      },
    ],
  });
  const [output] = built.outputs;
  if (output === undefined) throw new AggregateError(built.logs, `${entry} did not build`);
  return (await output.text()).replace(/^\s*\/\/ \S+\.ts\n/gm, "");
}
