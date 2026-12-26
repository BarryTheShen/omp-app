/**
 * The room each figure and chart of a reply takes in the chat's list, by its source and the chat's width. The list draws
 * other rows in the same views, so a view shows one figure after another: it began each with the height of the one
 * before it, or with the estimate again though the true height was known, and what stands under the figure moved each
 * time it scrolled in. Kept on the phone: a diagram's height is known only once it was drawn, and iOS ends the app daily.
 */
import { figureKey } from "@omp-app/visuals";
import { File, Paths } from "expo-file-system";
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
/** The figures a height is kept of; the one drawn longest ago goes first. */
const KEPT = 1_000;
/** Taller than any figure is drawn. */
const TALLEST = 5_000;
/** The figures that were on the screen since the app began. */
const seen = new Set<string>();
const file = () => new File(Paths.document, "figure-heights.json");
/** The heights figures had when they were drawn last, the newest last. Null until read. */
let heights: Map<string, number> | null = null;

function all(): Map<string, number> {
  if (heights !== null) return heights;
  try {
    const on = file();
    heights = new Map(on.exists ? (JSON.parse(on.textSync()) as [string, number][]) : []);
  } catch {
    // Not readable: each figure begins with its estimate once more.
    heights = new Map();
  }
  return heights;
}

function remember(figure: string, height: number): void {
  const kept = all();
  if (kept.get(figure) === height) return;
  kept.delete(figure);
  kept.set(figure, height);
  for (const oldest of [...kept.keys()].slice(0, -KEPT)) kept.delete(oldest);
  try {
    void file().write(JSON.stringify([...kept]));
  } catch {
    // Known for this run of the app only.
  }
}

/** A figure's name, by its source and the width it is drawn at. */
export function figureId(
  part: Extract<ReplyPart, { kind: "figure" | "chart" }>,
  width: number,
): string {
  if (part.kind === "chart") return `${part.key}:${width}`;
  const { kind, body, closed } = part.fence;
  return closed ? `${figureKey(kind, body)}:${width}` : `${OPEN}${kind}`;
}

/**
 * Hears a report: the height of a drawn figure is remembered. True when the view that shows `figure` goes by it. A
 * widget's own page can speak here as well, so what it says of a figure nobody saw, or of a height none has, is nothing.
 */
export function hearFigure(report: FigureReport, figure: string): boolean {
  if (!seen.has(report.figure) || !(report.height >= 0 && report.height <= TALLEST)) return false;
  if (report.drawn && !report.figure.startsWith(OPEN)) remember(report.figure, report.height);
  // One not drawn yet knows less than what is remembered of it.
  return report.figure === figure && (report.drawn || !all().has(figure));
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
  seen.add(figure);
  if (told?.figure === figure) return told.height;
  const known = all().get(figure);
  if (known !== undefined) return known;
  return streaming && told?.figure.startsWith(OPEN) === true ? told.height : estimate;
}

/** Forgets what was read this launch, for tests. */
export function forgetReadHeights(): void {
  heights = null;
}
