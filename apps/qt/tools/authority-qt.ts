// Whose word counts, for the Qt app: `qml/vendor/authority.mjs`, the web app's own words and rules (`quotes.ts`, `useYourYes.ts`,
// `vouched.ts`), so both apps say the same. The functions come over as they are written; what they ask of the browser and
// Qt's engine lacks (`Intl`, `flatMap`) is put beside them.
// Run again after those files change: `bun tools/authority-qt.ts` (`tools/authority.test.ts` says when it was forgotten).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  YOUR_YES_LINE_MAX,
  YOUR_YES_LINES_MAX,
} from "../../../packages/contracts/src/ports/A0/your-yes";
import { NOT_COUNTED, WORDS_MARK_CHANGED } from "../../ui/src/pairing/vouched";
import { quoteHead, quoteWords, standsAt } from "../../ui/src/panels/workbench/quotes";
import { linesFrom, listProblem, YOUR_YES } from "../../ui/src/settings/useYourYes";

export const AUTHORITY = join(import.meta.dir, "../qml/vendor/authority.mjs");

/** A function as a module of its own exports it: written as `function name` or as a constant. */
const exported = (one: (...args: never[]) => unknown): string => {
  const source = one.toString();
  return source.startsWith("function")
    ? `export ${source}`
    : `export const ${one.name} = ${source};`;
};

export function authorityCode(): string {
  const values = { YOUR_YES, NOT_COUNTED, WORDS_MARK_CHANGED };
  return `// Made by apps/qt/tools/authority-qt.ts from apps/ui/src (quotes.ts, useYourYes.ts, vouched.ts): do not edit.
import { whenText } from "../threads.mjs";

const WHEN = { format: whenText };
const YOUR_YES_LINE_MAX = ${YOUR_YES_LINE_MAX};
const YOUR_YES_LINES_MAX = ${YOUR_YES_LINES_MAX};
if (!Array.prototype.flatMap)
  Object.defineProperty(Array.prototype, "flatMap", {
    value: function (make) { return [].concat(...this.map(make)); },
    writable: true,
    configurable: true,
  });

${Object.entries(values)
  .map(([name, value]) => `export const ${name} = ${JSON.stringify(value, null, 2)};`)
  .join("\n")}

${[quoteHead, quoteWords, standsAt, linesFrom, listProblem].map(exported).join("\n")}
`;
}

if (import.meta.main) {
  writeFileSync(AUTHORITY, authorityCode());
  console.log(AUTHORITY);
}
