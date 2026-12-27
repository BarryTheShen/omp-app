/** How many rows a table shows, and holds: the rest is only counted. */
export const TABLE_ROWS = 5_000;

const SEPARATORS = [",", ";", "\t"] as const;
type Separator = (typeof SEPARATORS)[number];

export interface CsvTable {
  readonly head: readonly string[];
  /** The first `TABLE_ROWS` rows under the header. */
  readonly rows: readonly (readonly string[])[];
  /** How many rows there are under the header. */
  readonly total: number;
  /** Of the longest row shown: a row may have more fields than the header, or fewer. */
  readonly columns: number;
  readonly separator: Separator;
}

/**
 * Reads the row that starts at `from`. A field in quotes holds separators, line breaks and doubled quotes as they are; a
 * quote that never closes takes the rest of the text.
 */
function readRow(
  text: string,
  from: number,
  separator: Separator,
): { readonly fields: string[]; readonly next: number; readonly ended: boolean } {
  const fields: string[] = [];
  let at = from;
  for (;;) {
    let field = "";
    if (text[at] === '"') {
      at += 1;
      for (;;) {
        const quote = text.indexOf('"', at);
        const end = quote === -1 ? text.length : quote;
        field += text.slice(at, end);
        at = end + 1;
        if (text[at] !== '"' || quote === -1) break;
        field += '"';
        at += 1;
      }
    }
    const start = at;
    while (at < text.length) {
      const letter = text[at];
      if (letter === separator || letter === "\n" || letter === "\r") break;
      at += 1;
    }
    fields.push(field + text.slice(start, at));
    if (at >= text.length) return { fields, next: text.length, ended: false };
    const letter = text[at];
    at += letter === "\r" && text[at + 1] === "\n" ? 2 : 1;
    if (letter !== separator) return { fields, next: at, ended: true };
  }
}

/** The separator the first row is written with: the one it has most of outside quotes, a comma when it has none. */
function separatorOf(text: string, start: number): Separator {
  let best: Separator = ",";
  let most = 1;
  for (const separator of SEPARATORS) {
    const { length } = readRow(text, start, separator).fields;
    if (length > most) [best, most] = [separator, length];
  }
  return best;
}

/**
 * Reads a table written as text. `tabs`: its fields are apart by tabs, whatever its first row looks like (TSV).
 * `partial`: the text is a file's first part, whose last row may be cut and is left out.
 */
export function readCsv(
  text: string,
  { tabs, partial }: { readonly tabs: boolean; readonly partial: boolean },
): CsvTable {
  let at = text.startsWith("\uFEFF") ? 1 : 0;
  const separator = tabs ? "\t" : separatorOf(text, at);
  let head: readonly string[] | null = null;
  const rows: (readonly string[])[] = [];
  let total = 0;
  let columns = 0;
  while (at < text.length) {
    const { fields, next, ended } = readRow(text, at, separator);
    at = next;
    if (partial && !ended) break;
    // An empty line is no row.
    if (fields.length === 1 && fields[0] === "") continue;
    if (head === null) head = fields;
    else {
      total += 1;
      if (rows.length === TABLE_ROWS) continue;
      rows.push(fields);
    }
    columns = Math.max(columns, fields.length);
  }
  return { head: head ?? [], rows, total, columns, separator };
}

const POINT = /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[-+]?\d+)?\s?%?$/i;
const COMMA = /^[-+]?(?:\d{1,3}(?:[.\s]\d{3})+|\d+)?(?:,\d+)?\s?%?$/;

/** The number a field is written as (`1,234.5`, `-3e4`, `12 %`; with `comma`, `1.234,5`); null for any other text. */
function numberOf(field: string, comma: boolean): number | null {
  const text = field.trim();
  if (!/\d/.test(text) || !(comma ? COMMA : POINT).test(text)) return null;
  const plain = comma ? text.replace(/[.\s%]/g, "").replace(",", ".") : text.replace(/[,\s%]/g, "");
  return Number(plain);
}

/** Reads the numbers of one column. Where `;` stands between fields, a comma may stand before the decimals. */
export function numbersOf(
  { separator }: CsvTable,
  rows: CsvTable["rows"],
  column: number,
): (row: readonly string[]) => number | null {
  const comma =
    separator === ";" &&
    rows.some(
      (row) => /\d,\d/.test(row[column] ?? "") && numberOf(row[column] ?? "", true) !== null,
    );
  return (row) => numberOf(row[column] ?? "", comma);
}

/** The rows in the order of one column: numbers by their size, then words, and empty fields always last. */
export function sortRows(table: CsvTable, column: number, down: boolean): CsvTable["rows"] {
  const numberIn = numbersOf(table, table.rows, column);
  const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const sign = down ? -1 : 1;
  return table.rows
    .map((row) => ({ row, word: (row[column] ?? "").trim(), number: numberIn(row) }))
    .sort((a, b) => {
      if (a.word === "" || b.word === "") return Number(a.word === "") - Number(b.word === "");
      if (a.number !== null && b.number !== null) return sign * (a.number - b.number);
      if (a.number !== null || b.number !== null) return a.number !== null ? -sign : sign;
      return sign * words.compare(a.word, b.word);
    })
    .map(({ row }) => row);
}

/** As much of a field as its cell holds: one field may be megabytes long. */
export const CELL_LETTERS = 300;
/** A column is as wide as the longest of its first fields, within these. */
const MEASURED_ROWS = 100;
const LETTER_PX = 7.5;
export const MIN_COLUMN_PX = 64;
const MAX_COLUMN_PX = 320;

/** How a column of a table is drawn. */
export interface CsvColumn {
  readonly width: number;
  /** All its fields are numbers: they stand at the right, digit under digit. */
  readonly numbers: boolean;
}

export function columnsOf(table: CsvTable): readonly CsvColumn[] {
  const sample = table.rows.slice(0, MEASURED_ROWS);
  return Array.from({ length: table.columns }, (_, column) => {
    // A letter of Chinese is as wide as two others.
    const widthOf = (field = "") =>
      field.slice(0, CELL_LETTERS).replace(/[\u2e80-\uffff]/g, "xx").length;
    const longest = Math.max(
      // Room for the arrow of a sorted column.
      widthOf(table.head[column]) + 2,
      ...sample.map((row) => widthOf(row[column])),
    );
    const numberIn = numbersOf(table, sample, column);
    const filled = sample.filter((row) => (row[column] ?? "").trim() !== "");
    return {
      width: Math.min(MAX_COLUMN_PX, Math.max(MIN_COLUMN_PX, longest * LETTER_PX + 24)),
      numbers: filled.length > 0 && filled.every((row) => numberIn(row) !== null),
    };
  });
}
