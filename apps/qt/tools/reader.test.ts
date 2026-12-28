// What the desktop app reads tables, notebooks and archives with (`core/src/previews/reader.js`): the web's own code, as it
// is now, and an order of words that is the web's.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Collated } from "./collator";
import { READER, readerCode } from "./reader-qt";

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

test("the reader is made of the files as they are (`bun tools/reader-qt.ts`)", async () => {
  expect(readFileSync(READER, "utf8")).toBe(await readerCode());
});

test("cells, tips and outputs are cut where the web cuts them", () => {
  const numbers = (source: string): Record<string, string> =>
    Object.fromEntries(
      [...source.matchAll(/^(?:export )?const ([A-Z_]+) = ([\d_]+);/gm)].map(([, name, value]) => [
        name,
        value,
      ]),
    );
  const ours = numbers(read("./reader.ts"));
  const files = "../../ui/src/panels/files";
  const table = numbers(read(`${files}/csv.ts`) + read(`${files}/TableView.tsx`));
  const notebook = numbers(read(`${files}/notebook.ts`));
  for (const name of ["CELL_LETTERS", "TIP_LETTERS", "MEASURED_ROWS"])
    expect(ours[name]).toBe(table[name] ?? "");
  expect(ours.OUTPUT_LETTERS).toBe(notebook.OUTPUT_LETTERS ?? "");
});

test("a notebook's pages look as the web's, and none of their programs run", () => {
  const web = read("../../ui/src/panels/files/notebook.ts");
  const style = web.slice(web.indexOf("<style>") + 7, web.indexOf("</style>")).trim();
  const ours = read("../qml/WidgetView.qml");
  const from = ours.indexOf("stillStyle:");
  const said = [...ours.slice(from, ours.indexOf("/**", from)).matchAll(/"([^"]*)"/g)]
    .map((each) => each[1])
    .join("");
  expect(said.split("\\n")).toEqual(style.split("\n"));
  expect(ours).toContain(`script-src " + (still ? "'none'"`);
  expect(ours).toContain("javascriptEnabled: !view.still");
});

test("words are in the order of the web's collator", () => {
  const words = [
    "",
    " ",
    "a",
    "A",
    "b",
    "B",
    "é",
    "e",
    "f",
    "Zoë",
    "zoe",
    "zoo",
    "item 2",
    "item 10",
    "Item 10b",
    "10",
    "9",
    "007",
    "7.5",
    "7",
    "_x",
    "-x",
    "x-1",
    "x_1",
    "x 1",
    "x1",
    "(x)",
    "[x]",
    "#1",
    "$5",
    "a,b",
    "a.b",
    "a/b",
    "ab",
    "straße",
    "strasse",
    "стол",
    "Ñandu",
    "nandu",
    "2026-01-02",
    "2026-1-3",
    "北",
    "京",
  ];
  const real = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const { compare } = new Collated();
  const wrong: string[] = [];
  for (const a of words)
    for (const b of words)
      if (Math.sign(compare(a, b)) !== Math.sign(real.compare(a, b)))
        wrong.push(`${a} | ${b}: ${real.compare(a, b)}`);
  expect(wrong).toEqual([]);
});
