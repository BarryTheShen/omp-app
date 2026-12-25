import { expect, test } from "bun:test";
import { join } from "node:path";
import { Glob } from "bun";
import ts from "typescript";

const SOURCES = join(import.meta.dir, "../src");

/** A function that runs on the UI thread: its body starts with the word. */
function isWorklet(node: ts.Node): node is ts.FunctionLikeDeclaration {
  if (!ts.isFunctionLike(node)) return false;
  const body = (node as ts.FunctionLikeDeclaration).body;
  if (body === undefined || !ts.isBlock(body)) return false;
  const first = body.statements[0];
  return (
    first !== undefined &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "worklet"
  );
}

/** What a file makes at its top as it runs through it, and where; functions that are no worklets are there from its start. */
function madeIn(file: ts.SourceFile): Map<string, number> {
  const made = new Map<string, number>();
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const { name } of statement.declarationList.declarations)
        if (ts.isIdentifier(name)) made.set(name.text, statement.getEnd());
    } else if (ts.isClassDeclaration(statement) || isWorklet(statement)) {
      const { name } = statement;
      if (name !== undefined && ts.isIdentifier(name)) made.set(name.text, statement.getEnd());
    }
  }
  return made;
}

/** Each name a worklet at the file's top reads that is made only below it. */
function readTooEarly(file: ts.SourceFile): string[] {
  const made = madeIn(file);
  const found: string[] = [];
  const names = (node: ts.Node, worklet: ts.Node): void => {
    if (ts.isIdentifier(node) && (made.get(node.text) ?? 0) > worklet.getEnd())
      found.push(`${file.fileName}: ${node.text}`);
    ts.forEachChild(node, (child) => names(child, worklet));
  };
  const look = (node: ts.Node): void => {
    if (isWorklet(node)) names(node, node);
    // What is made inside another function is made as that one runs, with the whole file there.
    else if (!ts.isFunctionLike(node)) ts.forEachChild(node, look);
  };
  look(file);
  return found;
}

/**
 * The bundler gives a worklet what it reads at the place where it stands: a constant made further down is `undefined` in
 * it, on the phone only. The watcher of the message box told each frame behind the keyboard as a jump that way.
 */
test("a worklet at a file's top reads only what is made above it", async () => {
  const early: string[] = [];
  for (const name of new Glob("**/*.{ts,tsx}").scanSync(SOURCES)) {
    const text = await Bun.file(join(SOURCES, name)).text();
    if (text.includes('"worklet"'))
      early.push(...readTooEarly(ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)));
  }
  expect(early).toEqual([]);
});
