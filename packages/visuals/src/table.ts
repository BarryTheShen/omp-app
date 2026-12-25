/**
 * A Markdown table with numbers gets a chart under it: the first column that is not numbers names the rows (the x axis)
 * and every numeric column is a series. A column is numeric when each of its non-empty cells reads as one number, with
 * an optional currency sign before it and a unit after it (`$1,200`, `42%`, `3.5 ms`, `12k`). Years or months as row
 * names make a line chart (something over time); anything else a bar chart.
 */

import { plainMath } from "./plain-math";

/** What a chart under a table draws. */
export interface TableChart {
  kind: "bar" | "line";
  /** The rows' names, in order (the x axis). */
  labels: string[];
  series: ChartSeries[];
}

export interface ChartSeries {
  /** The column's header. */
  name: string;
  /** One value per row; null for an empty cell. */
  values: (number | null)[];
  /** The unit its cells were written with (`%`, `ms`, `$`…), when they all share one. */
  unit?: string;
}

/** Most rows and series a chart is drawn for; a bigger table stays a table. */
export const CHART_MAX_ROWS = 24;
export const CHART_MAX_SERIES = 4;

const CURRENCY = "$€£¥";
const UNITS = [
  "%",
  "ms",
  "s",
  "m",
  "h",
  "k",
  "K",
  "M",
  "B",
  "x",
  "×",
  "GB",
  "MB",
  "KB",
  "TB",
  "pt",
  "px",
];

/** A cell read as a number, or null when it is not exactly one number (with optional currency and unit). */
export function readNumber(cell: string): { value: number; unit?: string } | null {
  let text = stripEmphasis(cell.trim());
  if (text === "" || text.length > 40) return null;
  let unit: string | undefined;
  if (CURRENCY.includes(text[0] ?? "")) {
    unit = text[0];
    text = text.slice(1).trim();
  }
  let digits = 0;
  let end = 0;
  if (text[end] === "-" || text[end] === "+" || text[end] === "−") end++;
  while (end < text.length) {
    const c = text.charCodeAt(end);
    if (c >= 48 && c <= 57) digits++;
    else if (text[end] !== "," && text[end] !== ".") break;
    end++;
  }
  if (digits === 0) return null;
  const number = Number(text.slice(0, end).replace("−", "-").replaceAll(",", ""));
  if (!Number.isFinite(number)) return null;
  const rest = text.slice(end).trim();
  if (rest !== "") {
    if (unit !== undefined || !UNITS.includes(rest)) return null;
    unit = rest;
  }
  return unit === undefined ? { value: number } : { value: number, unit };
}

function stripEmphasis(text: string): string {
  let out = text;
  for (const mark of ["**", "__", "*", "_", "`"]) {
    if (out.length > mark.length * 2 && out.startsWith(mark) && out.endsWith(mark)) {
      out = out.slice(mark.length, -mark.length).trim();
    }
  }
  return out;
}

/**
 * A cell's words for a chart, which draws no Markdown: a link reads as its text, marked words without their marks, math as
 * Unicode ("Horizon $r_+$" is "Horizon r₊").
 */
function plainWords(cell: string): string {
  const linked = cell.replace(/!?\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, "$1");
  return plainMath(stripEmphasis(linked.trim()))
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/<br ?\/?>/gi, " ")
    .trim();
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Whether row names read as points in time: years, quarters, months or ISO dates. */
function overTime(labels: readonly string[]): boolean {
  return labels.every((label) => {
    const text = label.trim().toLowerCase();
    if (/^(19|20)\d\d$/.test(text)) return true;
    if (/^q[1-4]( (19|20)\d\d)?$/.test(text) || /^(19|20)\d\d q[1-4]$/.test(text)) return true;
    if (/^(19|20)\d\d-\d\d(-\d\d)?$/.test(text)) return true;
    return MONTHS.some((month) => text.startsWith(month)) && text.length <= 14;
  });
}

/** The chart for a table with this header and rows (cells as Markdown text), or null when it has nothing to chart. */
export function tableChart(
  header: readonly string[],
  rows: readonly (readonly string[])[],
): TableChart | null {
  if (rows.length < 2 || rows.length > CHART_MAX_ROWS || header.length < 2) return null;
  const numeric: number[] = [];
  let labelColumn = -1;
  for (let column = 0; column < header.length; column++) {
    let numbers = 0;
    let other = 0;
    for (const row of rows) {
      const cell = row[column] ?? "";
      if (cell.trim() === "" || cell.trim() === "-" || cell.trim() === "–") continue;
      if (readNumber(cell)) numbers++;
      else other++;
    }
    if (numbers >= 2 && other === 0) numeric.push(column);
    else if (labelColumn === -1 && other > 0) labelColumn = column;
  }
  // Years or dates in the first column name the rows even though they read as numbers.
  if (labelColumn === -1 && numeric[0] === 0 && overTime(rows.map((row) => row[0] ?? ""))) {
    labelColumn = numeric.shift() ?? 0;
  }
  if (labelColumn === -1 || numeric.length === 0 || numeric.length > CHART_MAX_SERIES) return null;
  const labels = rows.map((row) => plainWords(row[labelColumn] ?? ""));
  const series = numeric.map((column): ChartSeries => {
    const read = rows.map((row) => readNumber(row[column] ?? ""));
    const units = new Set(read.flatMap((cell) => (cell?.unit === undefined ? [] : [cell.unit])));
    const unit = units.size === 1 ? [...units][0] : undefined;
    return {
      name: plainWords(header[column] ?? ""),
      values: read.map((cell) => cell?.value ?? null),
      ...(unit === undefined ? {} : { unit }),
    };
  });
  // A table whose numbers are all row numbers or ids (1, 2, 3…) says nothing as a chart.
  if (series.every((one) => one.values.every((value, index) => value === index + 1))) return null;
  return { kind: overTime(labels) ? "line" : "bar", labels, series };
}
