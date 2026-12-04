// A reply cut into prose and code blocks (`qml/segments.mjs`), fences as CommonMark's.
import { describe, expect, test } from "bun:test";
import { segments } from "../qml/segments.mjs";

describe("a reply's code blocks", () => {
	test("prose and code in order, the language from the info string", () => {
		expect(segments("Run this:\n\n```bash title=x\nls -la\necho hi\n```\n\nThen look.")).toEqual([
			{ kind: "prose", text: "Run this:\n" },
			{ kind: "code", language: "bash", code: "ls -la\necho hi" },
			{ kind: "prose", text: "\nThen look." },
		]);
	});

	test("a longer fence holds a shorter one, tildes hold backticks, a block left open runs to the end", () => {
		expect(segments("````md\n```ts\nx\n```\n````")).toEqual([{ kind: "code", language: "md", code: "```ts\nx\n```" }]);
		expect(segments("~~~\n```\n~~~")).toEqual([{ kind: "code", language: "", code: "```" }]);
		expect(segments("```py\nprint(1)")).toEqual([{ kind: "code", language: "py", code: "print(1)" }]);
	});

	test("an indented fence loses its indent from each line; inline code and deeper fences stay prose", () => {
		expect(segments("  ```\n  a\n    b\n  ```")).toEqual([{ kind: "code", language: "", code: "a\n  b" }]);
		expect(segments("``` inline ` code ```")).toEqual([{ kind: "prose", text: "``` inline ` code ```" }]);
		expect(segments("- item\n\n    ```\n    x\n    ```")).toEqual([{ kind: "prose", text: "- item\n\n    ```\n    x\n    ```" }]);
	});

	test("no empty prose between blocks", () => {
		expect(segments("```\na\n```\n```\nb\n```")).toEqual([
			{ kind: "code", language: "", code: "a" },
			{ kind: "code", language: "", code: "b" },
		]);
	});

	test("a line break inside a paragraph shows, as the web's (breaks: true)", () => {
		expect(segments("hello\nagain\n\nnext")).toEqual([{ kind: "prose", text: "hello  \nagain\n\nnext" }]);
		expect(segments("- one\n  two\n- three")).toEqual([{ kind: "prose", text: "- one  \n  two  \n- three" }]);
		expect(segments("already  \nbroken\\\nend")).toEqual([{ kind: "prose", text: "already  \nbroken\\\nend" }]);
	});
});

describe("code as rich text", () => {
	test("each run in its colour, escaped; unknown languages as they are", async () => {
		const { codeHtml } = await import("../qml/segments.mjs");
		const colours = { keyword: "#ff7b72", string: "#a5d6ff" };
		expect(codeHtml('[["keyword","const"],[""," a = "],["string","\\"<b>\\""]]', "", colours)).toBe(
			'<div style="white-space:pre-wrap"><span style="color:#ff7b72">const</span> a = <span style="color:#a5d6ff">&quot;&lt;b&gt;&quot;</span></div>',
		);
		expect(codeHtml("", "a < b", colours)).toBe('<div style="white-space:pre-wrap">a &lt; b</div>');
		expect(codeHtml([["number", "1"]], "", colours)).toBe('<div style="white-space:pre-wrap">1</div>');
	});
});
