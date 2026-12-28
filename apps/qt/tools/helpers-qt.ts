// A chat's helpers (omp's subagents) for the Qt app: `qml/vendor/helpers.mjs`, the web's own rules (`tools/helpers.ts` says
// from which files), lowered to what Qt's engine reads, with the built-ins it lacks put in.
// Run again after those files change: `bun tools/helpers-qt.ts` (`tools/helpers.test.ts` says when it was forgotten).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { HELPERS_RECENT_MS } from "../../../packages/contracts/src/index";
import { AT, byNumbers, FLAT_MAP } from "./lacking";
import { webCode } from "./web-qt";

export const HELPERS = join(import.meta.dir, "../qml/vendor/helpers.mjs");
/** What the files ask of the contracts, and of React for the web's own components; more stops the build with its name. */
const GIVEN: ReadonlyMap<string, string> = new Map([
  [
    'import { HELPERS_RECENT_MS } from "@omp-app/contracts";',
    `const HELPERS_RECENT_MS = ${HELPERS_RECENT_MS};`,
  ],
  [
    'import { lookUp } from "@omp-app/contracts/chat";',
    "const lookUp = (table, word, other) => (table[word] === undefined ? other : table[word]);",
  ],
  ['import { useSyncExternalStore } from "react";', "const useSyncExternalStore = null;"],
]);
const NUMERIC = /(\w+\.id)\.localeCompare\((\w+\.id), undefined, \{ numeric: true \}\)/g;

function given(lowered: string): string {
  let code = lowered;
  for (const [asked, stands] of GIVEN) code = code.replace(asked, stands);
  return code.replace(NUMERIC, "byNumbers($1, $2)");
}

export async function helpersCode(): Promise<string> {
  const code = await webCode("helpers.ts", given);
  if (/\bfrom "|localeCompare/.test(code)) throw new Error("it asks for something Qt has not");
  return `// Made by apps/qt/tools/helpers-qt.ts from apps/ui/src/agents (tools/helpers.ts says which files): do not edit.
${FLAT_MAP}${AT}${byNumbers}
${code}`;
}

if (import.meta.main) {
  writeFileSync(HELPERS, await helpersCode());
  console.log(HELPERS);
}
