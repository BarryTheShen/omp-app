/**
 * A reply cut for the phone: runs of Markdown (drawn natively), the figures it writes (` ```mermaid `, ` ```svg `,
 * ` ```ui `, ` ```widget `), and a chart after each table with numbers. Figures and charts are drawn by the web app's own
 * code in a web view (`FigureDom`), so they look and behave as in the web app; the Markdown around them stays native.
 */
import {
  figureKey,
  splitFigures,
  type TableChart,
  tableChart,
  type VisualFence,
} from "@omp-app/visuals";

export type ReplyPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "figure"; readonly fence: VisualFence }
  | { readonly kind: "chart"; readonly chart: TableChart; readonly key: string };

const isFenceLine = (line: string) => /^\s*(```|~~~)/.test(line);
const isTableLine = (line: string) => line.trimStart().startsWith("|");
const isSeparator = (line: string) =>
  /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

/** A table row's cells: between its pipes, an escaped `\|` kept as text. */
function cells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const out: string[] = [];
  let cell = "";
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && text[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (text[i] === "|") {
      out.push(cell.trim());
      cell = "";
    } else cell += text[i];
  }
  out.push(cell.trim());
  return out;
}

/**
 * A run of Markdown cut after each table with numbers, its chart between. A table still at the very end of a
 * streaming reply may be getting rows: its chart waits. Tables inside code blocks are code.
 */
function withCharts(text: string, streaming: boolean): ReplyPart[] {
  const lines = text.split("\n");
  const parts: ReplyPart[] = [];
  let from = 0;
  let inCode = false;
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    if (isFenceLine(line)) inCode = !inCode;
    if (inCode || !isTableLine(line) || !isSeparator(lines[at + 1] ?? "")) {
      at++;
      continue;
    }
    const header = at;
    let end = at + 2;
    while (end < lines.length && isTableLine(lines[end] ?? "")) end++;
    at = end;
    if (streaming && lines.slice(end).every((rest) => rest.trim() === "")) continue;
    const chart = tableChart(cells(lines[header] ?? ""), lines.slice(header + 2, end).map(cells));
    if (chart === null) continue;
    parts.push({ kind: "text", text: lines.slice(from, end).join("\n") });
    parts.push({
      kind: "chart",
      chart,
      key: figureKey("svg", lines.slice(header, end).join("\n")),
    });
    from = end;
  }
  const rest = lines.slice(from).join("\n");
  if (rest.trim() !== "" || parts.length === 0) parts.push({ kind: "text", text: rest });
  return parts;
}

/** A reply's parts, in order. */
export function replyParts(text: string, streaming: boolean): ReplyPart[] {
  const parts: ReplyPart[] = [];
  for (const segment of splitFigures(text, streaming)) {
    if (segment.kind === "figure") parts.push(segment);
    else parts.push(...withCharts(segment.text, streaming));
  }
  return parts;
}
