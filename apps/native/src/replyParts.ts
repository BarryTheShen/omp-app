/**
 * A reply cut for the phone: runs of Markdown (drawn natively), the figures it writes (` ```mermaid `, ` ```svg `,
 * ` ```ui `, ` ```widget `), a chart after each table with numbers, and the pictures of the chat's folder that stand on
 * a line of their own (`PictureView`). Figures and charts are drawn by the web app's own code in a web view
 * (`FigureDom`), so they look and behave as in the web app; the Markdown around them stays native.
 */
import { type ThreadNames, withThreadNames } from "@omp-app/contracts";
import {
  figureKey,
  splitFigures,
  type TableChart,
  tableChart,
  type VisualFence,
} from "@omp-app/visuals";
import {
  addressesOf,
  cutPictures,
  type TextPicture,
} from "../../ui/src/vendor/collab-web/components/transcript/pictureText";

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
 * A run of Markdown cut after each table with numbers, its chart between. A table still at the very end of a
 * streaming reply may be getting rows: its chart waits. Tables inside code blocks are code.
 */
function withCharts(text: string, streaming: boolean, threads: ThreadNames | null): ReplyPart[] {
  // A thread's id stands in the chart as in its table: by its name.
  const row = (line = ""): string[] =>
    cells(line).map((cell) => withThreadNames(cell, (id) => threads?.get(id)));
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
    const chart = tableChart(row(lines[header]), lines.slice(header + 2, end).map(row));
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

/**
 * A reply's parts, in order; each run of Markdown with the addresses of the reply's links by reference. `threads`: those
 * the charts name.
 */
export function replyParts(
  text: string,
  streaming: boolean,
  threads: ThreadNames | null = null,
): ReplyPart[] {
  const segments = splitFigures(text, streaming);
  const parts = segments.flatMap((segment, nth): ReplyPart[] => {
    if (segment.kind === "figure") return [segment];
    // A table that a figure follows is whole. Its chart waited for the reply's end, and as it came then, each figure
    // after it was made anew in the place of the one before: all of them went blank for a moment.
    const last = streaming && nth === segments.length - 1;
    const cut = cutPictures(segment.text);
    return cut.flatMap((part, at) =>
      part.kind === "picture"
        ? [part]
        : withCharts(part.text, last && at === cut.length - 1, threads),
    );
  });
  const addresses = parts.length === 1 ? "" : addressesOf(text);
  if (addresses === "") return parts;
  return parts.map((part) =>
    part.kind === "text" ? { ...part, text: addresses + part.text } : part,
  );
}
