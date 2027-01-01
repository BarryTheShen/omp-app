/** A line of a JSON text that is laid out one value a line, for a view whose objects and lists fold. */
export interface JsonLine {
  /** How many objects and lists it stands in. */
  readonly depth: number;
  /** Its name in the object it stands in, in quotes as the file has it; null in a list, at the top and where one ends. */
  readonly name: string | null;
  /** The value as the file writes it; of an object or a list the bracket it begins or ends with, both of an empty one. */
  readonly value: string;
  /** Another one follows it in the same object or list. */
  readonly comma: boolean;
  /** Where an object or a list begins: the line it ends on, and how many it holds. */
  readonly ends: number | null;
  readonly holds: number;
}

const TOKEN = /"[^"\\]*(?:\\[\s\S][^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g;

/** The lines of a JSON text; null when it is none. A value stays as it is written: a long number keeps all its digits. */
export function jsonLines(text: string): readonly JsonLine[] | null {
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const lines: { -readonly [Part in keyof JsonLine]: JsonLine[Part] }[] = [];
  /** The lines of the objects and lists that have not ended yet. */
  const open: number[] = [];
  let name: string | null = null;
  const add = (value: string): void => {
    lines.push({ depth: open.length, name, value, comma: false, ends: null, holds: 0 });
    name = null;
  };
  for (const [token] of text.matchAll(TOKEN)) {
    const last = lines.at(-1);
    if (token === "{" || token === "[") {
      add(token);
      open.push(lines.length - 1);
    } else if (token === "}" || token === "]") {
      const begun = open.pop() ?? 0;
      const first = lines[begun];
      if (first === undefined) return null;
      if (begun === lines.length - 1) first.value += token;
      else {
        first.ends = lines.length;
        first.holds += 1;
        add(token);
      }
    } else if (token === ",") {
      if (last !== undefined) last.comma = true;
      const around = lines[open.at(-1) ?? -1];
      if (around !== undefined) around.holds += 1;
    } else if (token === ":") name = lines.pop()?.value ?? null;
    else add(token);
  }
  return lines;
}

/**
 * A JSON text written without line breaks, as programs write it, laid out one value a line: as it stands there is
 * nothing in it to fold. Null for one that has lines of its own, for a short one and for what is no JSON.
 */
export function laidOut(text: string): string | null {
  const packed = text.trim();
  if (packed.length < 80 || packed.includes("\n")) return null;
  return (
    jsonLines(packed)
      ?.map(
        ({ depth, name, value, comma }) =>
          `${"  ".repeat(depth)}${name === null ? "" : `${name}: `}${value}${comma ? "," : ""}`,
      )
      .join("\n") ?? null
  );
}

/** The lines of a text with a value on each of its own (`.jsonl`); one that is none, or was cut, stands as it is. */
export function jsonlLines(text: string): readonly JsonLine[] {
  const all: JsonLine[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const from = all.length;
    const own = jsonLines(line);
    if (own === null)
      all.push({ depth: 0, name: null, value: line, comma: false, ends: null, holds: 0 });
    else
      for (const each of own)
        all.push(each.ends === null ? each : { ...each, ends: each.ends + from });
  }
  return all;
}

/** The lines in view while those in `folded` hold back what is in them: one of them and its end are one row. */
export function jsonRows(
  lines: readonly JsonLine[],
  folded: ReadonlySet<number>,
): readonly number[] {
  const rows: number[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    rows.push(at);
    if (folded.has(at)) at = lines[at]?.ends ?? at;
  }
  return rows;
}

/** A text of no more lines than this is all open at first. */
const OPEN_LINES = 300;

/** What is folded at first: in a longer text everything that holds others, but one that holds the whole text. */
export function foldedAtFirst(lines: readonly JsonLine[]): ReadonlySet<number> {
  if (lines.length <= OPEN_LINES) return new Set();
  const outermost = lines[0]?.ends === lines.length - 1 ? 0 : -1;
  return new Set(lines.flatMap(({ ends }, at) => (ends !== null && at !== outermost ? [at] : [])));
}
