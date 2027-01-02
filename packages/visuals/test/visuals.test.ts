import { describe, expect, test } from "bun:test";
import {
  chartSize,
  chartSvg,
  chartValueLabel,
  estimateFigureHeight,
  figureKey,
  findVisualFences,
  fixMermaidRoot,
  isUiTree,
  mermaidConfig,
  plainMath,
  readNumber,
  repairVisualFences,
  sizedSvg,
  splitFigures,
  splitUi,
  stageDelays,
  stageSvg,
  tableChart,
  uiComponentsNamed,
} from "../src";

describe("visual fences", () => {
  test("a Mermaid type on the fence line moves into the body", () => {
    const [fence] = findVisualFences("```mermaid flowchart TD\nA --> B\n```\n");
    expect(fence?.body).toBe("flowchart TD\nA --> B");
    expect(fence?.closed).toBe(true);
  });

  test("a body that already has its type keeps it as it is", () => {
    const [fence] = findVisualFences("```mermaid flowchart LR\ngraph TD\nA --> B\n```");
    expect(fence?.body).toBe("graph TD\nA --> B");
    const [front] = findVisualFences("```mermaid flowchart\n---\ntitle: x\n---\nflowchart TD\n```");
    expect(front?.body.startsWith("---")).toBe(true);
  });

  test("attributes are read and left out of the kind", () => {
    const [fence] = findVisualFences('```svg title="Flow" caption="How it runs"\n<svg/>\n```');
    expect(fence).toMatchObject({
      kind: "svg",
      title: "Flow",
      caption: "How it runs",
      body: "<svg/>",
    });
  });

  test("a widget's libraries are read and kept when the fence is repaired", () => {
    const text = '- 3D\n\n    ```widget libs="Three, other" title="Cone"\n    <canvas></canvas>';
    const [fence] = findVisualFences(text);
    expect(fence?.libs).toEqual(["three", "other"]);
    expect(repairVisualFences(text)).toContain('```widget title="Cone" libs="three,other"\n');
    expect(findVisualFences("```widget\n<p></p>\n```")[0]?.libs).toBeUndefined();
  });

  test("an indented fence (in a list) is dedented and an unclosed one reported open", () => {
    const text = "- step\n\n    ```ui\n    <Card>\n      <Text>hi</Text>\n    </Card>";
    const [fence] = findVisualFences(text);
    expect(fence?.body).toBe("<Card>\n  <Text>hi</Text>\n</Card>");
    expect(fence?.closed).toBe(false);
    expect(repairVisualFences(text)).toBe(
      "- step\n\n```ui\n<Card>\n  <Text>hi</Text>\n</Card>\n```\n",
    );
  });

  test("a visual fence inside another language's code block is code", () => {
    expect(findVisualFences("````md\n```mermaid\nA-->B\n```\n````")).toEqual([]);
  });

  test("repair leaves other text and closed fences in place", () => {
    const text = "Before\n\n```mermaid graph TD\nA-->B\n```\n\nAfter";
    expect(repairVisualFences(text)).toBe("Before\n\n```mermaid\ngraph TD\nA-->B\n```\n\nAfter");
    expect(repairVisualFences("no figures")).toBe("no figures");
  });
});

describe("table charts", () => {
  test("numbers with units and currency", () => {
    expect(readNumber("$1,200")).toEqual({ value: 1200, unit: "$" });
    expect(readNumber("**42%**")).toEqual({ value: 42, unit: "%" });
    expect(readNumber("3.5 ms")).toEqual({ value: 3.5, unit: "ms" });
    expect(readNumber("v2")).toBeNull();
    expect(readNumber("12 apples")).toBeNull();
  });

  test("a numeric column against names is a bar chart", () => {
    const chart = tableChart(
      ["Model", "Speed", "Note"],
      [
        ["A", "12 ms", "fast"],
        ["B", "30 ms", "slow"],
      ],
    );
    expect(chart).toEqual({
      kind: "bar",
      labels: ["A", "B"],
      series: [{ name: "Speed", values: [12, 30], unit: "ms" }],
    });
  });

  test("years as row names make a line chart", () => {
    expect(
      tableChart(
        ["Year", "Users"],
        [
          ["2024", "10"],
          ["2025", "25"],
        ],
      )?.kind,
    ).toBe("line");
  });

  test("tables without anything to chart stay tables", () => {
    expect(
      tableChart(
        ["a", "b"],
        [
          ["x", "y"],
          ["z", "w"],
        ],
      ),
    ).toBeNull();
    expect(
      tableChart(
        ["#", "Name"],
        [
          ["1", "x"],
          ["2", "y"],
        ],
      ),
    ).toBeNull();
    expect(tableChart(["Name", "n"], [["only", "1"]])).toBeNull();
  });
});

describe("ui cards", () => {
  test("statements and markup split at the first line starting with <", () => {
    const source =
      'const [n, setN] = useState(2);\nconst twice = n * 2;\n<Card title="x">\n  <Stat value={twice} />\n</Card>';
    const { statements, markup } = splitUi(source);
    expect(statements).toBe("const [n, setN] = useState(2);\nconst twice = n * 2;\n");
    expect(markup.startsWith("<Card")).toBe(true);
    expect(uiComponentsNamed(source)).toEqual(["Card", "Stat"]);
  });
});

describe("what a card's program may answer", () => {
  test("a tree of elements and words is one, whatever else its program posts is not", () => {
    const card = (...children: unknown[]) => ({ type: "Card", props: {}, children });
    expect(isUiTree("words")).toBe(true);
    expect(isUiTree(card("a", card("b")))).toBe(true);
    expect(isUiTree({ type: "Card" })).toBe(false);
    expect(isUiTree({ type: "Card", props: null, children: [] })).toBe(false);
    expect(isUiTree(card({ type: 1, props: {}, children: [] }))).toBe(false);
    expect(isUiTree(card(null))).toBe(false);
    expect(isUiTree(null)).toBe(false);
  });

  test("one with no end of elements or levels is none", () => {
    let deep: unknown = "x";
    for (let level = 0; level < 200; level++) deep = { type: "Box", props: {}, children: [deep] };
    expect(isUiTree(deep)).toBe(false);
    const leaf = { type: "Row", props: {}, children: [] };
    expect(isUiTree({ type: "Box", props: {}, children: Array(100).fill(leaf) })).toBe(true);
    expect(isUiTree({ type: "Box", props: {}, children: Array(10_000).fill(leaf) })).toBe(false);
  });
});

describe("staged SVG", () => {
  const svg =
    '<svg viewBox="0 0 100 50" xmlns="http://www.w3.org/2000/svg">' +
    '<defs><marker id="m"><path d="M0 0L5 5"/></marker></defs>' +
    '<rect x="1" y="1" width="20" height="10"/>' +
    '<circle cx="80" cy="10" r="5" transform="translate(1 1)"/>' +
    '<path d="M21 6L75 10" fill="none" stroke="#000" marker-end="url(#m)"/>' +
    '<line x1="0" y1="0" x2="3" y2="4" stroke="#000"/>' +
    '<path d="M0 40L90 40" fill="none" stroke="#000" stroke-dasharray="4 2"/>' +
    '<text x="2" y="30">A</text>' +
    "</svg>";

  test("nodes, then edges, then labels; markers untouched; geometry unchanged", () => {
    const staged = stageSvg(svg);
    expect(staged).toContain(
      '<rect x="1" y="1" width="20" height="10" data-vs="n" style="animation-delay:0ms;"/>',
    );
    expect(staged).toContain('transform="translate(1 1)" data-vs="f"');
    expect(staged).toContain('marker-end="url(#m)" data-vs="e" pathLength="1"');
    expect(staged).toContain('data-vs="l" style="animation-delay:');
    expect(staged).toContain("--vl:5;");
    expect(staged).toContain('stroke-dasharray="4 2" data-vs="f"');
    expect(staged).toContain('<marker id="m"><path d="M0 0L5 5"/></marker>');
    expect(staged).toMatch(/<text x="2" y="30" data-vs="t"/);
    // Removing what staging adds gives the figure back.
    const unstaged = staged
      .replace(/<style>@keyframes[^<]*<\/style>/, "")
      .replace(/ data-vs="[a-z]"( pathLength="1")?( style="[^"]*")?/g, "");
    expect(unstaged).toBe(svg);
  });

  test("delays follow the stages and move back by the time already built", () => {
    expect(stageDelays(["node", "node", "edge", "label"])).toEqual([0, 70, 370, 720]);
    expect(stageSvg(svg, { elapsedMs: 5000 })).toContain("animation-delay:-5000ms;");
  });

  test("an existing inline style gets the delay in front; an animated one is left alone", () => {
    const one = stageSvg('<svg><rect style="fill:red"/><rect style="animation:spin 1s"/></svg>');
    expect(one).toContain('<rect style="animation-delay:0ms;fill:red" data-vs="n"/>');
    expect(one).toContain('<rect style="animation:spin 1s"/>');
  });

  test("Mermaid nodes fade as groups; their shapes come with them; text after", () => {
    const mermaid =
      '<svg viewBox="0 0 10 10"><style>.edge-animation-fast{animation:dash 1s}.edge-pattern-solid{stroke-dasharray:0}.edge-pattern-dashed{stroke-dasharray:3}</style>' +
      '<g class="node default" transform="translate(5 5)"><rect/><g class="label"><text>A</text></g></g>' +
      '<path class="flowchart-link edge-pattern-solid" d="M0 0L1 1"/>' +
      '<path class="flowchart-link edge-pattern-dashed" d="M0 0L1 1"/></svg>';
    const staged = stageSvg(mermaid);
    expect(staged).toContain('<g class="node default" transform="translate(5 5)" data-vs="f"');
    expect(staged).toContain("<rect/>");
    expect(staged).toContain('<text data-vs="t"');
    expect(staged).toContain('edge-pattern-solid" d="M0 0L1 1" data-vs="e"');
    expect(staged).toContain('edge-pattern-dashed" d="M0 0L1 1" data-vs="f"');
  });

  test("past 300 elements the whole figure fades", () => {
    const many = `<svg>${"<rect/>".repeat(301)}</svg>`;
    const staged = stageSvg(many);
    expect(staged).toContain("svg{animation:vs-f");
    expect(staged).not.toContain("data-vs");
  });

  test("what cannot be scanned is returned as it is", () => {
    expect(stageSvg("<svg><!-- open")).toBe("<svg><!-- open");
    expect(stageSvg("<div/>")).toBe("<div/>");
  });
});

describe("figures", () => {
  test("a Mermaid diagram cannot set styles of its own for the page it is drawn in", () => {
    const { secure } = mermaidConfig({
      dark: true,
      background: "#000",
      surface: "#111",
      text: "#eee",
      muted: "#888",
      border: "#444",
      accent: "#58f",
      font: "sans-serif",
    });
    for (const key of ["secure", "securityLevel", "themeCSS", "fontFamily", "altFontFamily"])
      expect(secure).toContain(key);
  });
  test("Mermaid's root sizes come from its viewBox", () => {
    const fixed = fixMermaidRoot(
      '<svg width="100%" style="max-width: 300px;" viewBox="0 0 300.5 120"><g/></svg>',
    );
    expect(fixed).toBe('<svg viewBox="0 0 300.5 120" width="301" height="120"><g/></svg>');
  });

  test("an SVG with only a viewBox gets its size; one with a size keeps it", () => {
    expect(sizedSvg('<svg viewBox="0 0 300 120"><g/></svg>')).toBe(
      '<svg viewBox="0 0 300 120" width="300" height="120"><g/></svg>',
    );
    expect(sizedSvg('<svg width="10" height="5" viewBox="0 0 300 120"/>')).toBe(
      '<svg width="10" height="5" viewBox="0 0 300 120"/>',
    );
  });

  test("heights are clamped and follow proportions", () => {
    expect(estimateFigureHeight("svg", '<svg viewBox="0 0 400 300">', 400)).toBe(300);
    expect(estimateFigureHeight("svg", '<svg viewBox="0 0 400 3000">', 400)).toBe(3000);
    expect(estimateFigureHeight("svg", '<svg viewBox="0 0 300 120">', 600)).toBe(120);
    // Its own size in pixels is the one it shows at, whatever its viewBox says.
    expect(
      estimateFigureHeight("svg", '<svg width="200" height="50" viewBox="0 0 300 120">', 600),
    ).toBe(50);
    expect(estimateFigureHeight("svg", '<svg width="100%" height="50">', 600)).toBe(320);
    expect(estimateFigureHeight("mermaid", "graph TD\nA-->B", 400)).toBe(200);
    expect(figureKey("svg", "<svg/>")).toBe(figureKey("svg", "<svg/>"));
    expect(figureKey("svg", "<svg/>")).not.toBe(figureKey("svg", "<svg />"));
  });
});

describe("crafted input finishes fast", () => {
  const crafted = [
    "<!DOCTYPE ".repeat(3000),
    `<svg>${"<style>".repeat(5000)}`,
    `<svg>${"<a ".repeat(10000)}`,
    `<svg>${'<g class="'.repeat(3000)}`,
    `${"```mermaid\n".repeat(3000)}`,
    `${"`".repeat(30000)}`,
    `<svg>${"<!--".repeat(7500)}`,
    `<svg ${'viewBox="'.repeat(3000)}>`,
  ];
  for (const [index, input] of crafted.entries()) {
    test(`input ${index}`, () => {
      const started = performance.now();
      stageSvg(input);
      stageSvg(input, { elapsedMs: 100 });
      findVisualFences(input);
      repairVisualFences(input);
      fixMermaidRoot(input);
      estimateFigureHeight("svg", input, 400);
      estimateFigureHeight("mermaid", input, 400);
      estimateFigureHeight("ui", input, 400);
      uiComponentsNamed(input);
      splitUi(input);
      readNumber(input);
      expect(performance.now() - started).toBeLessThan(100);
    });
  }
});

describe("table chart SVG", () => {
  const colors = {
    series: ["#111", "#222"],
    text: "#eee",
    muted: "#999",
    grid: "#333",
    font: "Inter",
  };

  test("bars left to right after the grid, legend for several series", () => {
    const chart = tableChart(
      ["Model", "Speed", "Cost"],
      [
        ["A", "12", "$3"],
        ["B", "30", "$5"],
      ],
    );
    expect(chart).not.toBeNull();
    const svg = chartSvg(chart as NonNullable<typeof chart>, colors);
    const bars = [...svg.matchAll(/class="vc-bar" style="--d:(\d+);/g)].map((m) => Number(m[1]));
    expect(bars).toHaveLength(4);
    expect(bars).toEqual([...bars].sort((a, b) => a - b));
    expect(bars[0]).toBeGreaterThan(0);
    expect(svg).toContain('class="vc-key"');
    expect(svg).not.toContain("<style>");
    expect(chartSvg(chart as NonNullable<typeof chart>, colors, { staged: true })).toContain(
      "@keyframes vc-grow",
    );
  });

  test("values become short labels with their unit", () => {
    expect(chartValueLabel(12500, "$")).toBe("$12.5k");
    expect(chartValueLabel(42, "%")).toBe("42%");
    expect(chartValueLabel(3.5, "ms")).toBe("3.5 ms");
    expect(chartValueLabel(1.234)).toBe("1.23");
    // Small ones keep their digits: an axis of 0.025 steps, a price of a third of a cent.
    expect([0, 0.025, 0.05, 0.075].map((tick) => chartValueLabel(tick))).toEqual([
      "0",
      "0.025",
      "0.05",
      "0.075",
    ]);
    expect(chartValueLabel(0.0033, "$")).toBe("$0.0033");
  });

  test("labels are escaped", () => {
    const svg = chartSvg(
      { kind: "bar", labels: ["<b>", "x"], series: [{ name: "a&b", values: [1, 2] }] },
      colors,
    );
    expect(svg).toContain("&lt;b&gt;");
    expect(svg).toContain("a&amp;b");
    expect(svg).not.toContain("<b>");
  });

  test("row names never print over each other: shortened to their room, every second one when that is too little", () => {
    const names = [
      "Size and Gravity",
      "X-ray pulsars",
      "Spacetime",
      "Equivalence",
      "Math of GR",
      "Curvature",
      "Waves and Ripples",
      "Black holes",
      "Cosmology",
      "Lensing",
      "Dark energy",
    ];
    const chart = tableChart(
      ["Topic", "Review", "Knew"],
      names.map((name, i) => [name, String((i % 7) + 1), String(i % 6)]),
    );
    const svg = chartSvg(chart as NonNullable<typeof chart>, colors);
    const axis = [
      ...svg.matchAll(
        /class="vc-axis"[^>]*x="([\d.]+)" y="([\d.]+)" text-anchor="middle">([^<]*)</g,
      ),
    ].map((m) => ({ x: Number(m[1]), y: Number(m[2]), text: m[3] ?? "" }));
    const lines = [...new Set(axis.map((name) => name.y))];
    expect(lines).toHaveLength(2);
    for (const y of lines) {
      const line = axis.filter((name) => name.y === y);
      expect(line.length).toBeGreaterThan(1);
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        // Centred names: half of each one's width (8 units a character) must fit between their centres.
        expect((b?.x ?? 0) - (a?.x ?? 0)).toBeGreaterThanOrEqual(
          4 * ((a?.text.length ?? 0) + (b?.text.length ?? 0)),
        );
      }
    }
    expect(axis.slice(0, 2).map((name) => name.text)).toEqual(["Size and", "Gravity"]);
    // The legend goes down by the names' second line, and the room reserved holds it.
    const legendAt = Math.max(
      ...[...svg.matchAll(/class="vc-val"[^>]*y="([\d.]+)"/g)].map((m) => Number(m[1])),
    );
    expect(legendAt).toBeGreaterThan(Math.max(...lines) + 12);
    expect(chartSize(chart as NonNullable<typeof chart>).height).toBeGreaterThan(legendAt + 8);
  });

  test("a long name gets a legend line of its own, so its range never runs into the next entry", () => {
    const keyLines = (svg: string) =>
      [...svg.matchAll(/class="vc-key"[^>]*><rect x="([\d.]+)" y="([\d.]+)"/g)].map((m) => [
        Number(m[1]),
        Number(m[2]),
      ]);
    const long = tableChart(
      ["Grade", "With the evaluation bonus", "Without it"],
      [
        ["A (93)", "73.6%", "83.6%"],
        ["A- (90)", "42.6%", "53.6%"],
      ],
    ) as NonNullable<ReturnType<typeof tableChart>>;
    const [first, second] = keyLines(chartSvg(long, colors));
    expect(first?.[1]).toBeLessThan(second?.[1] ?? 0);
    expect(first?.[0]).toBe(second?.[0]);
    // The room reserved holds both lines.
    expect(chartSize(long).height).toBe(220 + 48);
    const short = tableChart(
      ["Model", "Speed", "Cost"],
      [
        ["A", "12", "$3"],
        ["B", "30", "$5"],
      ],
    ) as NonNullable<ReturnType<typeof tableChart>>;
    const [a, b] = keyLines(chartSvg(short, colors));
    expect(a?.[1]).toBe(b?.[1]);
    expect(chartSize(short).height).toBe(220 + 24);
  });
});

describe("a reply cut at its figures", () => {
  test("text, figure, text; a reply without figures is one run, as it is", () => {
    const text = "Before\n\n```mermaid graph TD\nA-->B\n```\n\nAfter";
    const parts = splitFigures(text, false);
    expect(parts.map((part) => part.kind)).toEqual(["text", "figure", "text"]);
    const figure = parts[1];
    expect(figure?.kind === "figure" && figure.fence.body).toBe("graph TD\nA-->B");
    expect(splitFigures("plain *text*\n\n```ts\nconst a = 1;\n```", false)).toEqual([
      { kind: "text", text: "plain *text*\n\n```ts\nconst a = 1;\n```" },
    ]);
  });

  test("while streaming, a figure's fence line is held back until its language is known", () => {
    expect(splitFigures("Look:\n\n```mer", true)).toEqual([{ kind: "text", text: "Look:\n\n" }]);
    for (const signs of ["`", "``", "```", "~", "~~"])
      expect(splitFigures(`Look:\n\n${signs}`, true)).toEqual([
        { kind: "text", text: "Look:\n\n" },
      ]);
    expect(splitFigures("Look:\n\n`c", true)).toEqual([{ kind: "text", text: "Look:\n\n`c" }]);
    expect(splitFigures("Look:\n\n```ts", true)).toEqual([
      { kind: "text", text: "Look:\n\n```ts" },
    ]);
    const open = splitFigures("Look:\n\n```svg\n<svg viewBox", true);
    expect(open[1]?.kind === "figure" && open[1].fence.closed).toBe(false);
  });
});

describe("words in a chart's names", () => {
  test("a linked or marked name reads as its words, whole where its row has the room", () => {
    const chart = tableChart(
      ["Provider", "[Input](https://example.com/a_(b))", "**Cached** input", "`Output`"],
      [
        ["[Modal fast](https://modal.com/pricing#gpu)", "$0.25", "$0.003", "$1"],
        ["[DeepSeek, official](https://example.com)", "$0.15", "$0.002", "$0.6"],
        ["DeepSeek, *peak* hours", "$0.3", "$0.005", "$1.2"],
      ],
    ) as NonNullable<ReturnType<typeof tableChart>>;
    expect(chart.labels).toEqual(["Modal fast", "DeepSeek, official", "DeepSeek, peak hours"]);
    expect(chart.series.map((series) => series.name)).toEqual(["Input", "Cached input", "Output"]);
    const colors = { series: ["#111"], text: "#fff", muted: "#999", grid: "#333", font: "Inter" };
    const svg = chartSvg(chart, colors);
    const shown = [...svg.matchAll(/class="vc-axis"[^>]*text-anchor="middle">([^<]*)</g)].map(
      (m) => m[1],
    );
    expect(shown).toEqual(["Modal fast", "DeepSeek,", "official", "DeepSeek, peak", "hours"]);
  });

  test("words with stars, underlines or brackets of their own stay as they are", () => {
    const names = ["thread_open", "2 * 3 * 4", "a[0] (first)", "x_1 and y_2"];
    const chart = tableChart(
      ["Name", "n"],
      names.map((name, index) => [name, String(index + 3)]),
    );
    expect(chart?.labels).toEqual(names);
  });

  test("a table's math reads as text in its chart, and prices stay prices", () => {
    const chart = tableChart(
      ["Spin $a$", "Horizon $r_+$", "Ergosphere edge at the equator"],
      [
        ["0 (no spin)", "2", "2"],
        ["$0.5$ (half)", "1.87", "2"],
        ["$a \\to 1$", "1", "2"],
      ],
    );
    expect(chart?.series.map((series) => series.name)).toEqual([
      "Horizon r₊",
      "Ergosphere edge at the equator",
    ]);
    expect(chart?.labels).toEqual(["0 (no spin)", "0.5 (half)", "a → 1"]);
    expect(plainMath("$\\Delta t^2 \\le \\frac{1}{2}$ and \\(\\alpha_{max}\\)")).toBe(
      "Δt² ≤ 1/2 and αₘₐₓ",
    );
    expect(plainMath("between $5 and $10, or $ 3$")).toBe("between $5 and $10, or $ 3$");
  });
});
