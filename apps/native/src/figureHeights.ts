/**
 * The room each figure and chart of a reply takes in the chat's list, by its source and the chat's width. The list draws
 * other rows in the same views, so a view shows one figure after another: it began each with the height of the one
 * before it, or with the estimate again though the true height was known, and what stands under the figure moved each
 * time it scrolled in.
 */
import { figureKey } from "@omp-app/visuals";
import type { ReplyPart } from "./replyParts";

/** What a figure's web view tells (`FigureDom`). */
export interface FigureReport {
  /** The figure it is about (`figureId`): the view may show another one by the time it is heard. */
  readonly figure: string;
  readonly height: number;
  /** Drawn; else it holds its place with an estimate of its own. */
  readonly drawn: boolean;
}

/** The start of a figure's name while its fence is written: its source, and with it its name, is not known yet. */
const OPEN = "open:";
/** The heights figures had when they were drawn last, while the app runs. */
const heights = new Map<string, number>();

/** A figure's name, by its source and the width it is drawn at. */
export function figureId(
  part: Extract<ReplyPart, { kind: "figure" | "chart" }>,
  width: number,
): string {
  if (part.kind === "chart") return `${part.key}:${width}`;
  const { kind, body, closed } = part.fence;
  return closed ? `${figureKey(kind, body)}:${width}` : `${OPEN}${kind}`;
}

/** Hears a report: the height of a drawn figure is remembered. True when the view that shows `figure` goes by it. */
export function hearFigure(report: FigureReport, figure: string): boolean {
  if (report.drawn && !report.figure.startsWith(OPEN)) heights.set(report.figure, report.height);
  // One not drawn yet knows less than what is remembered of it.
  return report.figure === figure && (report.drawn || !heights.has(figure));
}

/**
 * The room for `figure`: as its view told last (`told`), as remembered, else `estimate`. One whose fence was closed just
 * now keeps what it had while it was written.
 */
export function figureRoom(
  figure: string,
  told: FigureReport | null,
  streaming: boolean,
  estimate: number,
): number {
  if (told?.figure === figure) return told.height;
  const known = heights.get(figure);
  if (known !== undefined) return known;
  return streaming && told?.figure.startsWith(OPEN) === true ? told.height : estimate;
}
