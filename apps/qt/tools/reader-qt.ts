// The reader of tables, JSON, notebooks and archives for the Qt app: `core/src/previews/reader.js`, made from the web's own
// (`tools/reader.ts` says from which files), and run in QuickJS by `core/src/previews.rs`.
// Run again after those files change: `bun tools/reader-qt.ts` (`tools/reader.test.ts` says when it was forgotten).
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const READER = join(import.meta.dir, "../core/src/previews/reader.js");

export async function readerCode(): Promise<string> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "reader.ts")],
    target: "browser",
    format: "iife",
  });
  const [output] = built.outputs;
  if (output === undefined) throw new AggregateError(built.logs, "reader.ts did not build");
  const code = (await output.text()).replace(/^\s*\/\/ \S+\.ts\n/gm, "");
  return `// Made by apps/qt/tools/reader-qt.ts from apps/ui/src/panels/files (csv.ts, json.ts, notebook.ts, archive.ts): do not edit.\n${code}`;
}

if (import.meta.main) {
  writeFileSync(READER, await readerCode());
  console.log(READER);
}
