// The transcript's Markdown read into blocks as the web reads it (`qml/mdblocks.mjs`, the web's own parser): the kinds,
// the nesting and the web's spacing between blocks, and inline text as Qt's rich text.
import { describe, expect, test } from "bun:test";
import { blocks, cutAt, inlineHtml, marker, pieces } from "../qml/mdblocks.mjs";

const STYLE = { link: "#9dbcff", codeFill: "#161619", codeInk: "#a5d6ff", mono: "Geist Mono", codeSize: 12, serif: "Source Serif 4" };

describe("blocks", () => {
  test("paragraphs, a heading and a list keep the web's collapsed margins", () => {
    const out = blocks("One\n\n## Two\n\nThree\n\n- a\n- b\n", null, STYLE);
    expect(out.map((each) => [each.kind, each.gap])).toEqual([["p", 0], ["h", 14], ["p", 6], ["list", 6]]);
    expect(out[1]).toMatchObject({ level: 2, slug: "two", text: "Two" });
    expect(out[3].items.map((item) => item.blocks[0].html)).toEqual(["a", "b"]);
  });

  test("a nested list sits inside its item, 6 px under the item's words", () => {
    const out = blocks("- outer\n  - inner\n", null, STYLE);
    const item = out[0].items[0];
    expect(item.blocks.map((each) => [each.kind, each.gap])).toEqual([["p", 0], ["list", 6]]);
    expect(item.blocks[1].items[0].blocks[0].html).toBe("inner");
  });

  test("tasks, tables, quotes, rules, code and equations", () => {
    const out = blocks("- [x] done\n- [ ] open\n\n| a | b |\n|:-|-:|\n| 1 | 2 |\n\n> said\n\n---\n\n```ts\nlet x\n```\n\n$$\nx^2\n$$\n", null, STYLE);
    expect(out.map((each) => each.kind)).toEqual(["list", "table", "quote", "hr", "code", "math"]);
    expect(out[0].items.map((item) => [item.task, item.checked])).toEqual([[true, true], [true, false]]);
    expect(out[1]).toMatchObject({ align: ["left", "right"], head: ["a", "b"], rows: [["1", "2"]] });
    expect(out[4]).toMatchObject({ code: "let x", language: "ts" });
    expect(out[5].tex.trim()).toBe("x^2");
  });

  test("a single newline is a line break, as the web's `breaks` option makes it", () => {
    expect(blocks("one\ntwo", null, STYLE)[0].html).toBe("one<br/>two");
  });

  test("a known thread id links, an unknown word stays text", () => {
    const html = blocks("see mx772rugka1b7v and abcdefgh", { mx772rugka1b7v: true }, STYLE)[0].html;
    expect(html).toContain('href="omp-thread:mx772rugka1b7v"');
    expect(html).not.toContain("omp-thread:abcdefgh");
  });

  test("code and equations in a heading or a table take its size, as the web's em sizes do", () => {
    const asked: number[] = [];
    const style = { ...STYLE, equation: (_tex: string, _display: boolean, scale = 1) => {
      asked.push(scale);
      return { url: "data:,", width: 10, height: 10 };
    } };
    const out = blocks("# `a` $x$\n\nSee `b` $y$\n\n| `c` | $z$ |\n|-|-|\n| 1 | 2 |\n", null, style);
    expect(asked).toEqual([17 / 14, 1, 12.5 / 14]);
    expect(out[0].html).toContain(`font-size:${Math.round(12 * 17 / 14 * 10) / 10}px`);
    expect(out[1].html).toContain("font-size:12px");
    expect(out[2].head[0]).toContain(`font-size:${Math.round(12 * 12.5 / 14 * 10) / 10}px`);
  });
});

describe("inline text", () => {
  test("marks, code, links and escapes", () => {
    const [p] = blocks("**b** *i* ~~s~~ `c <x>` [l](https://e.com) 1 < 2", null, STYLE);
    expect(p.html).toContain("<b>b</b>");
    expect(p.html).toContain("<i>i</i>");
    expect(p.html).toContain("<s>s</s>");
    expect(p.html).toContain("c&nbsp;&lt;x&gt;");
    expect(p.html).toContain('<a href="https://e.com" style="color:#9dbcff; text-decoration:none;">l</a>');
    expect(p.html).toContain("1 &lt; 2");
  });

  test("an image is a link to it, never fetched; a secret placeholder is a chip with its name", () => {
    const [p] = blocks("![shot](https://e.com/a.png) $$TOKEN_ABCDEFGH12$$", null, STYLE);
    expect(p.html).toContain('<a href="https://e.com/a.png"');
    expect(p.html).toContain("Image: shot");
    expect(p.html).toContain("TOKEN");
    expect(p.html).not.toContain("ABCDEFGH12");
  });

  test("no link inside a link's words", () => {
    expect(inlineHtml([{ type: "link", href: "https://a", tokens: [{ type: "link", href: "https://b", tokens: [{ type: "text", text: "x" }] }] }], STYLE, false))
      .toBe('<a href="https://a" style="color:#9dbcff; text-decoration:none;">x</a>');
  });
});

test("markers", () => {
  expect(marker(true, 3, 1)).toBe("4.");
  expect(marker(false, 1, 0)).toBe("\u2022");
});

test("an equation is typeset where the style can, its source kept where it cannot", () => {
  const typeset = { ...STYLE, equation: (tex: string, display: boolean) => (tex === "bad" ? null : { url: `data:${tex}:${display}`, width: 30.2, height: 18.1 }) };
  expect(blocks("so $x^2$ here", null, typeset)[0].html).toContain('<img src="data:x^2:false" width="31" height="19" style="vertical-align: middle"/>');
  // A click on an inline formula shows its LaTeX (MdBlocks.qml): it is a link carrying its source.
  expect(blocks("so $x^2$ here", null, typeset)[0].html).toContain('<a href="omp-tex:x%5E2" style="text-decoration:none;"><img src="data:x^2:false"');
  // One that does not parse: its source in KaTeX's error red, as the web's `throwOnError: false`; untypeset, as typed.
  expect(blocks("so $bad$ here", null, typeset)[0].html).toContain('<span style="color:#cc0000;">bad</span>');
  expect(blocks("so $bad$ here", null, STYLE)[0].html).toContain("$bad$");
  expect(blocks("$$\nx\n$$\n", null, typeset)[0]).toMatchObject({ kind: "math", drawn: { url: "data:x:true" } });
});

describe("a reply's figures, as the web draws them", () => {
  const drawn = { url: "data:image/svg+xml;base64,AA", width: 300, height: 120 };
  const seen: string[] = [];
  const style = {
    diagram: (source: string) => {
      seen.push(`diagram:${source}`);
      return drawn;
    },
    svgImage: (svg: string) => {
      seen.push(`svg:${svg.slice(0, 40)}`);
      return drawn;
    },
    chartColors: { series: ["#111"], text: "#eee", muted: "#999", grid: "#333", font: "Inter" },
  };

  test("a diagram and an SVG are figures drawn by the session; a card and a widget are their own blocks", () => {
    seen.length = 0;
    const text = [
      "Before",
      "",
      "```mermaid flowchart TD",
      "A-->B",
      "```",
      "",
      "```svg",
      '<svg viewBox="0 0 300 120"/>',
      "```",
      "",
      "```ui",
      "<Card/>",
      "```",
      "",
      "```widget",
      "<canvas></canvas>",
      "```",
    ].join("\n");
    const kinds = blocks(text, null, style).map((block: { kind: string }) => block.kind);
    expect(kinds).toEqual(["p", "figure", "figure", "card", "widget"]);
    expect(seen).toEqual(["diagram:flowchart TD\nA-->B", 'svg:<svg viewBox="0 0 300 120" width="300" h']);
  });

  test("a fence still being written holds its room, nothing of its source drawn", () => {
    seen.length = 0;
    const [, figure] = blocks("Look:\n\n```mermaid\ngraph TD\nA-->", null, { ...style, streaming: true });
    expect(figure).toMatchObject({ kind: "figure", closed: false, drawn: null });
    expect(figure.height).toBeGreaterThan(0);
    expect(seen).toEqual([]);
    expect(blocks("Look:\n\n```mer", null, { ...style, streaming: true }).map((b: { kind: string }) => b.kind)).toEqual(["p"]);
  });

  test("a table with numbers gets its chart, except while it may still be getting rows", () => {
    const table = "| Model | Speed |\n|---|---|\n| A | 12 ms |\n| B | 30 ms |";
    expect(blocks(table, null, style).map((b: { kind: string }) => b.kind)).toEqual(["table", "chart"]);
    expect(blocks(table, null, { ...style, streaming: true }).map((b: { kind: string }) => b.kind)).toEqual(["table"]);
    expect(blocks(`${table}\n\nAfter`, null, { ...style, streaming: true }).map((b: { kind: string }) => b.kind)).toEqual([
      "table",
      "chart",
      "p",
    ]);
  });
});

describe("a long text", () => {
  test("is cut after a line that ends near the limit, or right there", () => {
    expect(cutAt("short", 40_000)).toBe(5);
    expect(cutAt(`${"a".repeat(39_000)}\n${"b".repeat(9_000)}`, 40_000)).toBe(39_000);
    expect(cutAt("x".repeat(50_000), 40_000)).toBe(40_000);
  });

  test("its rest comes in pieces that lose nothing but the line ends they were cut at", () => {
    const lines = Array.from({ length: 9_000 }, (_, index) => `line ${index}`).join("\n");
    const parts = pieces(`\n${lines}`, 20_000);
    expect(parts.every((part) => part.length <= 20_000)).toBe(true);
    expect(parts.join("\n")).toBe(lines);
    const solid = "x".repeat(50_000);
    expect(pieces(solid, 20_000).map((part) => part.length)).toEqual([20_000, 20_000, 10_000]);
    expect(pieces("", 20_000)).toEqual([]);
  });
});
