import { expect, test } from "bun:test";
import { replyParts } from "../src/replyParts";

const TABLE = ["| Model | Speed |", "|---|---|", "| Alpha | 12 ms |", "| Beta | 30 ms |"].join(
  "\n",
);

test("a reply's figures and the chart under a table with numbers come out between its Markdown", () => {
  const text = ["Intro", "", "```mermaid graph TD", "A-->B", "```", "", TABLE, "", "After"].join(
    "\n",
  );
  const parts = replyParts(text, false);
  expect(parts.map((part) => part.kind)).toEqual(["text", "figure", "text", "chart", "text"]);
  const figure = parts[1];
  expect(figure?.kind === "figure" && figure.fence.body).toBe("graph TD\nA-->B");
  const chart = parts[3];
  expect(chart?.kind === "chart" && chart.chart.series[0]?.values).toEqual([12, 30]);
  expect(parts[2]?.kind === "text" && parts[2].text.trim()).toBe(TABLE);
});

test("a table still at the end of a streaming reply has no chart yet; one in code or without numbers never does", () => {
  expect(replyParts(`Rows:\n\n${TABLE}\n`, true).map((part) => part.kind)).toEqual(["text"]);
  expect(replyParts(`Rows:\n\n${TABLE}\n\nMore`, true).map((part) => part.kind)).toEqual([
    "text",
    "chart",
    "text",
  ]);
  expect(replyParts(`\`\`\`md\n${TABLE}\n\`\`\``, false).map((part) => part.kind)).toEqual([
    "text",
  ]);
  expect(replyParts("| a | b |\n|---|---|\n| x | y |\n| z | w |", false)).toHaveLength(1);
  // A thread's id in a row's name reads there as the thread's name.
  const byThread = "| Thread | n |\n|---|---|\n| `mx772rugka1b7v` | 5 |\n| other | 7 |";
  const threads = new Map([["mx772rugka1b7v", "The disk"]]);
  const chart = replyParts(byThread, false, threads)[1];
  expect(chart?.kind === "chart" && chart.chart.labels).toEqual(["The disk", "other"]);
});

test("from its first word to its last and once saved, a figure, a chart and a picture keep their places", () => {
  const figure = (words: string) => ["```ui", `<Text>${words}</Text>`, "```"].join("\n");
  const text = [
    "Intro",
    figure("one"),
    TABLE,
    "",
    figure("two"),
    "![A picture](docs/a.png)",
    TABLE,
    "",
    "Words between",
    "",
    TABLE,
    figure("three"),
    "The end.",
  ].join("\n");
  const drawn = (written: string, streaming: boolean) =>
    replyParts(written, streaming).flatMap(({ kind }, at) => (kind === "text" ? [] : [[at, kind]]));
  let before: ReturnType<typeof drawn> = [];
  for (let letters = 1; letters <= text.length; letters += 1) {
    const now = drawn(text.slice(0, letters), true);
    expect(now.slice(0, before.length)).toEqual(before);
    before = now;
  }
  expect(drawn(text, false)).toEqual(before);
  expect(before).toHaveLength(7);
});

test("a cell's escaped pipe is text, not a column", () => {
  const parts = replyParts("| Name | n |\n|---|---|\n| a\\|b | 5 |\n| c | 7 |", false);
  const chart = parts.find((part) => part.kind === "chart");
  expect(chart?.kind === "chart" && chart.chart.labels).toEqual(["a|b", "c"]);
});

test("a picture of the folder on a line of its own stands between the text, one in code or a sentence does not", () => {
  const text = [
    "Before:",
    "![Old](docs/old.png)",
    "![New](docs/new.png) ![Both](docs/both.png)",
    "",
    "```md",
    "![Code](docs/code.png)",
    "```",
    "As in ![this](docs/this.png).",
  ].join("\n");
  const parts = replyParts(text, false);
  expect(parts.map((part) => (part.kind === "picture" ? part.alt : part.kind))).toEqual([
    "text",
    "Old",
    "New",
    "Both",
    "text",
  ]);
});

test("a link by reference finds its address in each run its reply is cut in; a remark in brackets is no address", () => {
  const address = '[1]: https://example.com/docs "The docs"';
  const text = `As [the docs][1] say.\n\n\`\`\`svg\n<svg></svg>\n\`\`\`\n\nSee [them][1].\n\n[note]: only a remark\n\n${address}\n`;
  const runs = replyParts(text, false).flatMap((part) => (part.kind === "text" ? [part.text] : []));
  expect(runs).toHaveLength(2);
  for (const run of runs) expect(run.startsWith(`${address}\n\n`)).toBe(true);
  expect(replyParts("As [the docs][1] say.\n\n[1]: https://example.com", false)).toEqual([
    { kind: "text", text: "As [the docs][1] say.\n\n[1]: https://example.com" },
  ]);
});
