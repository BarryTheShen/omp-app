// The transcript's Markdown read into blocks as the web reads it (`qml/mdblocks.mjs`, the web's own parser): the kinds,
// the nesting and the web's spacing between blocks, and inline text as Qt's rich text.
import { describe, expect, test } from "bun:test";
import {
  between,
  blocks,
  cutAt,
  cutPictures,
  inlineHtml,
  marker,
  parts,
  picturesOn,
  pieces,
  withoutPictures,
} from "../qml/mdblocks.mjs";
import { madeFiles } from "../tests/app/made";

const STYLE = {
  link: "#9dbcff",
  codeFill: "#161619",
  codeInk: "#a5d6ff",
  mono: "Geist Mono",
  codeSize: 12,
  serif: "Source Serif 4",
};

describe("blocks", () => {
  test("paragraphs, a heading and a list keep the web's collapsed margins", () => {
    const out = blocks("One\n\n## Two\n\nThree\n\n- a\n- b\n", null, STYLE);
    expect(out.map((each) => [each.kind, each.gap])).toEqual([
      ["p", 0],
      ["h", 14],
      ["p", 6],
      ["list", 6],
    ]);
    expect(out[1]).toMatchObject({ level: 2, slug: "two", text: "Two" });
    expect(out[3].items.map((item) => item.blocks[0].html)).toEqual(["a", "b"]);
  });

  test("a nested list sits inside its item, 6 px under the item's words", () => {
    const out = blocks("- outer\n  - inner\n", null, STYLE);
    const item = out[0].items[0];
    expect(item.blocks.map((each) => [each.kind, each.gap])).toEqual([
      ["p", 0],
      ["list", 6],
    ]);
    expect(item.blocks[1].items[0].blocks[0].html).toBe("inner");
  });

  test("tasks, tables, quotes, rules, code and equations", () => {
    const out = blocks(
      "- [x] done\n- [ ] open\n\n| a | b |\n|:-|-:|\n| 1 | 2 |\n\n> said\n\n---\n\n```ts\nlet x\n```\n\n$$\nx^2\n$$\n",
      null,
      STYLE,
    );
    expect(out.map((each) => each.kind)).toEqual(["list", "table", "quote", "hr", "code", "math"]);
    expect(out[0].items.map((item) => [item.task, item.checked])).toEqual([
      [true, true],
      [true, false],
    ]);
    expect(out[1]).toMatchObject({
      align: ["left", "right"],
      head: ["a", "b"],
      rows: [["1", "2"]],
    });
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
    const style = {
      ...STYLE,
      equation: (_tex: string, _display: boolean, scale = 1) => {
        asked.push(scale);
        return { url: "data:,", width: 10, height: 10 };
      },
    };
    const out = blocks(
      "# `a` $x$\n\nSee `b` $y$\n\n| `c` | $z$ |\n|-|-|\n| 1 | 2 |\n",
      null,
      style,
    );
    expect(asked).toEqual([17 / 14, 1, 12.5 / 14]);
    expect(out[0].html).toContain(`font-size:${Math.round(((12 * 17) / 14) * 10) / 10}px`);
    expect(out[1].html).toContain("font-size:12px");
    expect(out[2].head[0]).toContain(`font-size:${Math.round(((12 * 12.5) / 14) * 10) / 10}px`);
  });
});

describe("inline text", () => {
  test("marks, code, links and escapes", () => {
    const [p] = blocks("**b** *i* ~~s~~ `c <x>` [l](https://e.com) 1 < 2", null, STYLE);
    expect(p.html).toContain("<b>b</b>");
    expect(p.html).toContain("<i>i</i>");
    expect(p.html).toContain("<s>s</s>");
    expect(p.html).toContain("c &lt;x&gt;");
    expect(p.html).toContain(
      '<a href="https://e.com" style="color:#9dbcff; text-decoration:none;">l</a>',
    );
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
    expect(
      inlineHtml(
        [
          {
            type: "link",
            href: "https://a",
            tokens: [{ type: "link", href: "https://b", tokens: [{ type: "text", text: "x" }] }],
          },
        ],
        STYLE,
        false,
      ),
    ).toBe('<a href="https://a" style="color:#9dbcff; text-decoration:none;">x</a>');
  });
});

test("markers", () => {
  expect(marker(true, 3, 1)).toBe("4.");
  expect(marker(false, 1, 0)).toBe("\u2022");
});

test("an equation is typeset where the style can, its source kept where it cannot", () => {
  const typeset = {
    ...STYLE,
    equation: (tex: string, display: boolean) =>
      tex === "bad" ? null : { url: `data:${tex}:${display}`, width: 30.2, height: 18.1 },
  };
  expect(blocks("so $x^2$ here", null, typeset)[0].html).toContain(
    '<img src="data:x^2:false" width="31" height="19" style="vertical-align: middle"/>',
  );
  // A click on an inline formula shows its LaTeX (MdBlocks.qml): it is a link carrying its source.
  expect(blocks("so $x^2$ here", null, typeset)[0].html).toContain(
    '<a href="omp-tex:x%5E2" style="text-decoration:none;"><img src="data:x^2:false"',
  );
  // One that does not parse: its source in KaTeX's error red, as the web's `throwOnError: false`; untypeset, as typed.
  expect(blocks("so $bad$ here", null, typeset)[0].html).toContain(
    '<span style="color:#cc0000;">bad</span>',
  );
  expect(blocks("so $bad$ here", null, STYLE)[0].html).toContain("$bad$");
  expect(blocks("$$\nx\n$$\n", null, typeset)[0]).toMatchObject({
    kind: "math",
    drawn: { url: "data:x:true" },
  });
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
    expect(seen).toEqual([
      "diagram:flowchart TD\nA-->B",
      'svg:<svg viewBox="0 0 300 120" width="300" h',
    ]);
  });

  test("a fence still being written holds its room, nothing of its source drawn", () => {
    seen.length = 0;
    const [, figure] = blocks("Look:\n\n```mermaid\ngraph TD\nA-->", null, {
      ...style,
      streaming: true,
    });
    expect(figure).toMatchObject({ kind: "figure", closed: false, drawn: null });
    expect(figure.height).toBeGreaterThan(0);
    expect(seen).toEqual([]);
    expect(
      blocks("Look:\n\n```mer", null, { ...style, streaming: true }).map(
        (b: { kind: string }) => b.kind,
      ),
    ).toEqual(["p"]);
  });

  test("a table with numbers gets its chart, except while it may still be getting rows", () => {
    const table = "| Model | Speed |\n|---|---|\n| A | 12 ms |\n| B | 30 ms |";
    expect(blocks(table, null, style).map((b: { kind: string }) => b.kind)).toEqual([
      "table",
      "chart",
    ]);
    expect(
      blocks(table, null, { ...style, streaming: true }).map((b: { kind: string }) => b.kind),
    ).toEqual(["table"]);
    expect(
      blocks(`${table}\n\nAfter`, null, { ...style, streaming: true }).map(
        (b: { kind: string }) => b.kind,
      ),
    ).toEqual(["table", "chart", "p"]);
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

describe("a long text in parts", () => {
  type Block = { kind: string; gap: number; foot?: number };
  /** The blocks of each part put together, as `MarkdownText` stands them under one another. */
  const together = (text: string, least: number): Block[] => {
    const cut = parts(text, least);
    const drawn = cut.parts.map((part: string, at: number) =>
      blocks(part, null, STYLE, {
        first: at === 0,
        last: at === cut.parts.length - 1,
        defined: cut.defined,
      }),
    );
    return drawn.flatMap((some: Block[], at: number) =>
      some.map((block, index) =>
        at > 0 && index === 0 ? { ...block, gap: between(drawn[at - 1], some) } : block,
      ),
    );
  };
  const long = (seed: number) => madeFiles(seed)["plan.md"] ?? "";

  test("a short one is one part", () => {
    expect(parts("One\n\nTwo", 2_000)).toMatchObject({
      starts: [0],
      parts: ["One\n\nTwo"],
      defined: "",
    });
    expect(parts("", 2_000).parts).toEqual([""]);
  });

  test("its parts lose nothing, are small, and their blocks and spaces are those of the whole", () => {
    for (const seed of [1, 2, 3, 4]) {
      const text = long(seed);
      const cut = parts(text, 2_000);
      expect(cut.parts.join("")).toBe(text);
      expect(cut.parts.length).toBeGreaterThan(20);
      expect(Math.max(...cut.parts.map((part: string) => part.length))).toBeLessThan(8_000);
      expect(together(text, 2_000)).toEqual(blocks(text, null, STYLE));
    }
  });

  test("a reply's parts stay as they are while it grows, whatever comes at once", () => {
    const text = long(5).slice(0, 12_000);
    const whole = parts(text, 600);
    let was: ReturnType<typeof parts> | undefined;
    for (let end = 1; end <= text.length; end += 1 + ((end * 7) % 23)) {
      const now = parts(text.slice(0, end), 600, was);
      expect(now.starts).toEqual(whole.starts.slice(0, now.starts.length));
      if (was !== undefined)
        expect(now.parts.slice(0, was.parts.length - 1)).toEqual(was.parts.slice(0, -1));
      was = now;
    }
    expect(parts(text, 600, was)).toEqual(whole);
    // Another text is read from its start.
    expect(parts(`Another. ${text}`, 600, was)).toEqual(parts(`Another. ${text}`, 600));
  });

  test("no part ends in a fence, a list with empty lines, a table or an equation", () => {
    const fence = `\`\`\`js\n${"const a = 1;\n\n# no heading\n\n".repeat(200)}\`\`\``;
    const list = Array.from(
      { length: 60 },
      (_, at) => `${at + 1}. item ${at}\n\n   more of it`,
    ).join("\n\n");
    const nested = `- one\n\n  \`\`\`\n${"  x\n\n".repeat(120)}  \`\`\`\n\n- two`;
    const table = `| a | b |\n| --- | --- |\n${"| some words | and more |\n".repeat(120)}`;
    const equation = `$$\na\n\n${"b + c\n\n".repeat(100)}$$`;
    const text = [
      fence,
      "Then words.",
      list,
      "Words again.",
      nested,
      "More.",
      table,
      "After it.",
      equation,
      "The very end of it.",
    ].join("\n\n");
    expect(parts(text, 500).parts.map((part: string) => part.trim().split("\n").at(-1))).toEqual([
      "```",
      "   more of it",
      "- two",
      "| some words | and more |",
      "$$",
      "The very end of it.",
    ]);
    expect(together(text, 500)).toEqual(blocks(text, null, STYLE));
  });

  test("a link defined at its end is known in every part", () => {
    const text = `${"See [the plan][p].\n\n".repeat(30)}[p]: https://example.com/plan`;
    const shown = JSON.stringify(together(text, 100));
    expect(shown.match(/https:\/\/example\.com\/plan/g)?.length).toBe(30);
  });

  test("a paragraph without an end is cut where it is four times as long, between words", () => {
    const words = "some words of it ".repeat(6_000);
    const cut = parts(words, 2_000);
    expect(cut.parts.join("")).toBe(words);
    expect(cut.parts.every((part: string) => part.length <= 8_001 && !/^\S*\w$/.test(part))).toBe(
      true,
    );
    expect(parts("x".repeat(20_000), 2_000).parts.map((part: string) => part.length)).toEqual([
      8_000, 8_000, 4_000,
    ]);
    const log = Array.from({ length: 3_000 }, (_, at) => `line ${at} of a log`).join("\n");
    expect(Math.max(...parts(log, 2_000).parts.map((part: string) => part.length))).toBeLessThan(
      8_100,
    );
  });
});

describe("pictures of the chat's folder", () => {
  // The rule is the web's and the phone's (`pictureText.ts`), by its own cases.
  test("a line of nothing but the folder's own pictures counts; any other does not", () => {
    expect(picturesOn("![The new page](/home/me/docs/look.png)")).toEqual([
      { href: "/home/me/docs/look.png", alt: "The new page" },
    ]);
    expect(picturesOn('  ![](a.jpg) ![b](<two words.PNG> "a title") ')).toEqual([
      { href: "a.jpg", alt: "" },
      { href: "two words.PNG", alt: "b" },
    ]);
    for (const line of [
      "![elsewhere](https://example.com/look.png)",
      "![a page](docs/look.svg)",
      "See ![this](a.png)",
      "- ![in a list](a.png)",
      "    ![in code](a.png)",
      "![not ended](a.png",
      "",
    ])
      expect(picturesOn(line)).toBeNull();
  });

  test("a text is cut at its lines of pictures, not at one in a code block or a sentence", () => {
    const text = [
      "Before:",
      "![Old](docs/old.png)",
      "",
      "![New](docs/new.png) ![Both](docs/both.png)",
      "```md",
      "![Code](docs/code.png)",
      "```",
      "As in ![this](docs/this.png).",
    ].join("\n");
    const runs = cutPictures(text).map((run) => (run.kind === "picture" ? run.alt : run.text));
    expect(runs.slice(0, 4)).toEqual(["Before:", "Old", "New", "Both"]);
    expect(runs[4]).toContain("![Code](docs/code.png)");
    expect(runs).toHaveLength(5);
    expect(cutPictures("a\n\nb")).toEqual([{ kind: "text", text: "a\n\nb" }]);
    // They load themselves; what the rest links to is loaded ahead.
    expect(withoutPictures(text)).not.toContain("old.png");
    expect(withoutPictures(text)).toContain("this.png");
  });

  const own = { ...STYLE, picture: (href) => (href.startsWith("/") ? null : `at/${href}`) };

  test("each is a block 6 px from the words around it, and what follows a table still reads as one", () => {
    const out = blocks("Before:\n![Old](old.png)\n# After\n\n| a |\n|---|\n| b |", null, own);
    expect(out.map((each) => [each.kind, each.gap])).toEqual([
      ["p", 0],
      ["picture", 6],
      ["h", 14],
      ["table", 8],
    ]);
    expect(out[1]).toMatchObject({ href: "old.png", alt: "Old", path: "at/old.png" });
  });

  test("one outside the folder, or in a text of no folder, is a link", () => {
    for (const style of [own, STYLE]) {
      const [only] = blocks("![Out <here>](/etc/look.png)", null, style);
      expect(only.kind).toBe("p");
      expect(only.html).toContain('<a href="/etc/look.png"');
      expect(only.html).toContain("Image: Out &lt;here&gt;");
    }
  });
});
