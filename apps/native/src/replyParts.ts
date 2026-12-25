/**
 * A reply cut for the phone: runs of Markdown (drawn natively), the figures it writes (` ```mermaid `, ` ```svg `,
 * ` ```ui `, ` ```widget `), a chart after each table with numbers, and the pictures of the chat's folder that stand on
 * a line of their own (`PictureView`). Figures and charts are drawn by the web app's own code in a web view
 * (`FigureDom`), so they look and behave as in the web app; the Markdown around them stays native.
 */
import {
  figureKey,
  splitFigures,
  type TableChart,
  tableChart,
  type VisualFence,
} from "@omp-app/visuals";
import { picturesOn, type TextPicture } from "./pictureText";

export type ReplyPart =
  | { readonly kind: "text"; readonly text: string }
  | ({ readonly kind: "picture" } & TextPicture)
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
 * A run of Markdown cut after each table with numbers, its chart between, and at each line of pictures. A table still at
 * the very end of a streaming reply may be getting rows: its chart waits. What is inside code blocks is code.
 */
function cutText(text: string, streaming: boolean): ReplyPart[] {
  const lines = text.split("\n");
  const parts: ReplyPart[] = [];
  let from = 0;
  const textTo = (end: number): void => {
    const run = lines.slice(from, end).join("\n");
    if (run.trim() !== "") parts.push({ kind: "text", text: run });
  };
  let inCode = false;
  let at = 0;
  while (at < lines.length) {
    const line = lines[at] ?? "";
    if (isFenceLine(line)) inCode = !inCode;
    const pictures = inCode ? null : picturesOn(line);
    if (pictures !== null) {
      textTo(at);
      for (const picture of pictures) parts.push({ kind: "picture", ...picture });
      at++;
      from = at;
      continue;
    }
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
    textTo(end);
    parts.push({
      kind: "chart",
      chart,
      key: figureKey("svg", lines.slice(header, end).join("\n")),
    });
    from = end;
  }
  textTo(lines.length);
  return parts.length === 0 ? [{ kind: "text", text }] : parts;
}

/** A reply's parts, in order. */
export function replyParts(text: string, streaming: boolean): ReplyPart[] {
  const parts: ReplyPart[] = [];
  for (const segment of splitFigures(text, streaming)) {
    if (segment.kind === "figure") parts.push(segment);
    else parts.push(...cutText(segment.text, streaming));
  }
  return parts;
}
