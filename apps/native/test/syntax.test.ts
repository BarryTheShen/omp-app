import { expect, test } from "bun:test";
import { codeLines, HIGHLIGHT_MAX_CHARS, languageOf, roleOf, textBlocks } from "../src/syntax";

test("a span's classes take the colour role the web's syntax.css gives them", () => {
  expect(roleOf(["hljs-keyword"])).toBe("keyword");
  expect(roleOf(["hljs-title", "function_"])).toBe("function");
  expect(roleOf(["hljs-title", "class_"])).toBe("type");
  expect(roleOf(["hljs-variable", "constant_"])).toBe("number");
  expect(roleOf(["hljs-built_in"])).toBe("type");
  expect(roleOf(["hljs-emphasis"])).toBeNull();
});

test("TypeScript comes back as lines of coloured runs, with every character kept", () => {
  const code = 'export const answer = sum([1, 2]); // a < b && "x"\nlet total = 0;';
  const lines = codeLines(code, "ts");
  expect(lines).not.toBeNull();
  const text = (lines ?? []).map((line) => line.map((run) => run.text).join("")).join("\n");
  expect(text).toBe(code);
  const first = lines?.[0] ?? [];
  expect(first.find((run) => run.text === "export")?.role).toBe("keyword");
  expect(first.find((run) => run.text.startsWith("// a < b"))).toMatchObject({
    role: "comment",
    italic: true,
  });
  expect(lines?.[1]?.find((run) => run.text === "0")?.role).toBe("number");
});

test("a comment over several lines keeps its colour on each line", () => {
  const lines = codeLines("/* one\ntwo */\nx", "js") ?? [];
  expect(lines[0]?.[0]).toMatchObject({ text: "/* one", role: "comment" });
  expect(lines[1]?.[0]).toMatchObject({ text: "two */", role: "comment" });
});

test("an unknown language, no extension or too much code gives no colours", () => {
  expect(codeLines("x", "")).toBeNull();
  expect(codeLines("x", "nolanguage")).toBeNull();
  expect(codeLines("x".repeat(HIGHLIGHT_MAX_CHARS + 1), "ts")).toBeNull();
});

test("a file's language comes from its extension, or its name for a few", () => {
  expect(languageOf("src/app.TS".split("/")[1] ?? "")).toBe("ts");
  expect(languageOf("Dockerfile")).toBe("dockerfile");
  expect(languageOf(".bashrc")).toBe("");
  expect(languageOf("long.txt")).toBe("txt");
});

test("a long file parts between its functions, not in a comment, and nothing of it is lost", () => {
  const one = (at: number) => [
    `/* what ${at} does`,
    "",
    "   and why */",
    `function f${at}() {`,
    ...Array(20).fill("  work();"),
    "}",
    "",
  ];
  const text = Array.from({ length: 60 }, (_, at) => one(at).join("\n")).join("\n");
  const blocks = textBlocks(text);
  expect(blocks.join("\n")).toBe(text);
  expect(blocks.length).toBeGreaterThan(5);
  for (const block of blocks) expect(block.startsWith("/* what")).toBe(true);
  // One that offers no such place is parted all the same.
  expect(textBlocks("  x\n".repeat(1_000)).length).toBe(8);
});
