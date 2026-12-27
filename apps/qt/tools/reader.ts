// What the desktop app's reader (`core/src/previews.rs`) runs: the web's own reading of tables, JSON, notebooks and archives
// (`apps/ui/src/panels/files`: `csv.ts`, `json.ts`, `notebook.ts`, `archive.ts`), and their answers cut to what the window shows.
// Each answer's rows are pieces of JSON in JSON: the window reads a piece when it shows it.
// `bun tools/reader-qt.ts` makes `core/src/previews/reader.js` from this file.
import "./collator";
import {
  type ArchiveNode,
  archiveRows,
  archiveTree,
  openAtFirst,
} from "../../ui/src/panels/files/archive";
import { type CsvTable, numbersOf, readCsv, sortRows } from "../../ui/src/panels/files/csv";
import { foldedAtFirst, jsonLines, jsonlLines } from "../../ui/src/panels/files/json";
import {
  fenced,
  markdownParts,
  type NotebookCell,
  type NotebookOutput,
  readNotebook,
} from "../../ui/src/panels/files/notebook";

/** `TableView.tsx`'s. */
const CELL_LETTERS = 300;
const TIP_LETTERS = 2_000;
const MEASURED_ROWS = 100;
/** `NotebookView.tsx`'s. */
const OUTPUT_LETTERS = 100_000;
/** The rows of one piece. */
const PIECE = 50;
/** Up to this many letters a table's fields come as long as their tips are, of a longer one as long as their cells. */
const LONG_TABLE = 2 * 1024 * 1024;
/** A longer JSON text is only its source, as on the phone (`phoneViewer.ts`). */
const JSON_LETTERS = 5_000_000;
/** The longest page the window's web view takes (2 MB, as an address). */
const PAGE_BYTES = 1_900_000;

let table: CsvTable | null = null;

const pieces = (rows: readonly unknown[]): string[] => {
  const made: string[] = [];
  for (let at = 0; at < rows.length; at += PIECE)
    made.push(JSON.stringify(rows.slice(at, at + PIECE)));
  return made;
};

/** A column's longest field, in letters, and whether all of them are numbers (`columnsOf` in `TableView.tsx`). */
function columnsOf(of: CsvTable): readonly (readonly [number, boolean])[] {
  const sample = of.rows.slice(0, MEASURED_ROWS);
  return Array.from({ length: of.columns }, (_, column) => {
    const widthOf = (field = "") =>
      field.slice(0, CELL_LETTERS).replace(/[\u2e80-\uffff]/g, "xx").length;
    const longest = Math.max(
      widthOf(of.head[column]) + 2,
      ...sample.map((row) => widthOf(row[column])),
    );
    const numberIn = numbersOf(of, sample, column);
    const filled = sample.filter((row) => (row[column] ?? "").trim() !== "");
    return [longest, filled.length > 0 && filled.every((row) => numberIn(row) !== null)] as const;
  });
}

/** A notebook's pictures, which the reader's host keeps as files; its cells name them by their place here. */
let pictures: string[] = [];
const pictureAt = (address: string): number => pictures.push(address) - 1;

function outputOf(output: NotebookOutput): object {
  if (output.kind === "picture") return { kind: "picture", at: pictureAt(output.address) };
  if (output.kind === "html" && encodeURIComponent(output.text).length > PAGE_BYTES)
    return { kind: "long" };
  if (output.kind !== "text" && output.kind !== "error") return output;
  const more = Math.max(0, output.text.length - OUTPUT_LETTERS);
  return { kind: output.kind, text: output.text.slice(0, OUTPUT_LETTERS), more };
}

function cellOf(cell: NotebookCell, language: string): object {
  if (cell.kind === "markdown") {
    const parts = markdownParts(cell).map((part) =>
      part.kind === "picture"
        ? { kind: "picture", at: pictureAt(part.address), alt: part.alt }
        : { kind: "markdown", text: part.text },
    );
    return { kind: "markdown", parts };
  }
  if (cell.kind === "raw")
    return { kind: "raw", parts: [outputOf({ kind: "text", text: cell.source })] };
  const source = cell.source.trim() === "" ? "" : fenced(cell.source, language);
  return { kind: "code", run: cell.run, source, parts: cell.outputs.map(outputOf) };
}

/** Every folder's place. */
function foldersOf(nodes: readonly ArchiveNode[], found = new Set<string>()): Set<string> {
  for (const { path, children } of nodes)
    if (children !== null) {
      found.add(path);
      foldersOf(children, found);
    }
  return found;
}

const readers = {
  /** A table's text; it is held for `order`. */
  table(text: string, { tabs, partial }: { readonly tabs: boolean; readonly partial: boolean }) {
    table = readCsv(text, { tabs, partial });
    const letters = text.length > LONG_TABLE ? CELL_LETTERS : TIP_LETTERS;
    const cut = (row: readonly string[]) => row.map((field) => field.slice(0, letters));
    return {
      head: cut(table.head),
      columns: columnsOf(table),
      total: table.total,
      count: table.rows.length,
      piece: PIECE,
      pieces: pieces(table.rows.map(cut)),
    };
  },
  /** The table's rows by one column: where each stands in the file. */
  order(_: string, { column, down }: { readonly column: number; readonly down: boolean }) {
    if (table === null) return [];
    const at = new Map(table.rows.map((row, index) => [row, index]));
    return sortRows(table, column, down).map((row) => at.get(row));
  },
  /** A JSON text's lines, and where its objects and lists begin, end, and which of them are folded at first. */
  json(text: string, { each }: { readonly each: boolean }) {
    const lines = text.length > JSON_LETTERS ? null : each ? jsonlLines(text) : jsonLines(text);
    if (lines === null) return { unread: true };
    const folded = foldedAtFirst(lines);
    return {
      count: lines.length,
      piece: PIECE,
      pieces: pieces(lines.map(({ depth, name, value, comma }) => [depth, name, value, comma])),
      holders: lines.flatMap(({ ends, holds }, at) =>
        ends === null ? [] : [[at, ends, holds, folded.has(at)]],
      ),
    };
  },
  notebook(text: string) {
    const notebook = readNotebook(text);
    if (notebook === null) return { unread: true };
    pictures = [];
    const cells = notebook.cells.map((cell) => JSON.stringify(cellOf(cell, notebook.language)));
    return { cells, pictures };
  },
  /** An archive's names (the port's answer) as rows, each folder over what it holds: `[name, size, time, depth, folder]`. */
  archive(answer: string) {
    const { entries, more } = JSON.parse(answer);
    const tree = archiveTree(entries);
    const first = openAtFirst(tree);
    const rows = archiveRows(tree, foldersOf(tree));
    return {
      rows: rows.map(({ node, depth }) => [
        node.name,
        node.size,
        node.modifiedMs ?? 0,
        depth,
        node.children !== null,
      ]),
      open: rows.flatMap(({ node }, index) =>
        first.has(node.path) && node.children !== null ? [index] : [],
      ),
      files: entries.filter((entry: { directory?: boolean }) => entry.directory !== true).length,
      names: entries.length,
      unpacked: tree.reduce((sum, { size }) => sum + size, 0),
      more,
    };
  },
};

(globalThis as { read?: unknown }).read = (
  what: keyof typeof readers,
  text: string,
  how: string,
): string =>
  JSON.stringify((readers[what] as (text: string, how: unknown) => unknown)(text, JSON.parse(how)));
