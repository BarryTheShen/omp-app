import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import ts from "typescript";

/**
 * The texts of the web app and the iPhone app are written in one style (docs/development.md, "Texts"). This holds them to
 * the points a program can check; it stands here because this package has TypeScript's own parser.
 */
const APPS = join(import.meta.dir, "../..");

/** What a text must not have, and what it says instead. */
const RULES: readonly (readonly [fault: RegExp, instead: string])[] = [
  [
    /\b\w+(?:n['’]t|['’](?:re|ve|ll|m))\b|\b(?:it|that|there|here|what|who|let)['’]s\b/i,
    "no contraction",
  ],
  [/\b(?:cancell(?:ed|ing)|colours?|behaviours?|licences?)\b/i, "American spelling"],
  [/;(?=\s|$)|\s[–—]\s|[a-z)”"]: [a-z]+(?: [^\s,]+){3}/, "two sentences"],
  [/\bpictures?\b/i, "image"],
  [/\bhelpers?\b/i, "subagent"],
  [/\bfor good\b/i, "permanently"],
  [/\b(?:go(?:es|ing)?|went) on\b/i, "continue"],
  [/\bput(?:s|ting)? (?:\w+ )?(?:back|away|aside)\b/i, "restore, close"],
  [/\bturn(?:s|ed|ing)? down\b|\blets? (?:\w+ )?in\b/i, "deny, allow"],
  [/\b(?:app['’]s computer|this machine)\b/i, "server"],
  [/\bclick(?:s|ed|ing)?\b/i, "select"],
];
/** Names of things in the app, and the mouse's own gestures. */
const ALLOWED = /What['’]s new|Don['’]t build it|\b(?:right|double)-click\b/gi;

/** No texts for the person who uses the app: records, a prompt for a model, and a page that is being written anew. */
const SKIPPED =
  /\.test\.|\.d\.ts$|\/(?:vendor|perf|generated)\/|diagnostics\.ts$|setup\/proposal\.ts$|panels\/browser\/|BrowserTab\.tsx$/;
/** Attributes that hold no text. */
const NAMES =
  /^(?:className|style|id|key|name|type|role|variant|size|href|src|viewBox|data-.*|testID|tone|kind|side|align)$/;
const CODE = /=>|[{}<>]|\bvar\(--|:\s*\S+;/;

/** What's new of an earlier day keeps the words it was written in. */
const isOldNews = (node: ts.Node): boolean =>
  ts.isObjectLiteralExpression(node) &&
  node.properties.some(
    (part) =>
      ts.isPropertyAssignment(part) &&
      part.name.getText() === "when" &&
      ts.isStringLiteralLike(part.initializer) &&
      part.initializer.text < "2026-12-13",
  );
/** What a failed check of the app's own code says, in the browser's console. */
const isForTheLog = (node: ts.Node): boolean =>
  ts.isCallExpression(node) && /^(?:console\.\w+|warnOnce)$/.test(node.expression.getText());

/** What a person can read in a file: text between tags, and strings that begin as a sentence does. */
function textsOf(path: string): { line: number; text: string }[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(join(APPS, path), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const found: { line: number; text: string }[] = [];
  const add = (node: ts.Node, said: string): void => {
    const text = said
      .replace(/&\w+;/g, "&")
      .replace(/<\/?b>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!/^[A-Z“"(…].*\s/.test(text) || CODE.test(text)) return;
    found.push({ line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return;
    if (isOldNews(node) || isForTheLog(node)) return;
    if (ts.isJsxAttribute(node) && NAMES.test(node.name.getText())) return;
    if (ts.isJsxText(node) || ts.isStringLiteralLike(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node))
      add(
        node,
        node.head.text + node.templateSpans.map((span) => `…${span.literal.text}`).join(""),
      );
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("the apps' texts are in one plain style", () => {
  const faults: string[] = [];
  let read = 0;
  for (const app of ["ui", "native"])
    for (const name of new Glob(`${app}/src/**/*.{ts,tsx}`).scanSync(APPS)) {
      if (SKIPPED.test(name)) continue;
      for (const { line, text } of textsOf(name)) {
        read += 1;
        const plain = text.replace(ALLOWED, "");
        for (const [fault, instead] of RULES) {
          const found = fault.exec(plain);
          if (found !== null)
            faults.push(`apps/${name}:${line} “${text}”: ${instead}, not “${found[0].trim()}”`);
        }
      }
    }
  expect(faults).toEqual([]);
  // The texts are still found where they stand.
  expect(read).toBeGreaterThan(3000);
});
