import type { ClientTraceReport } from "@omp-app/contracts";
import { clientTags, frameMarks, watchFrames } from "./frames";

/** At most this many reports per page load, at least this far apart, so the log keeps a sample, not a stream. */
const MOST_REPORTS = 30;
const APART_MS = 2_000;
/** A drag of fewer moves is a click on the edge, not a resize. */
const LEAST_MOVES = 5;

/** What a press starts resizing: a divider between panes (dockview's `.dv-sash`), the chat list's edge, another edge. */
function edgeOf(target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  if (target.closest(".dv-sash") !== null) return "pane-divider";
  const separator = target.closest('[role="separator"]');
  if (separator === null) return null;
  return separator.getAttribute("aria-label") === "Resize the chat list"
    ? "list-edge"
    : "other-edge";
}

/**
 * Measures the frames of each drag that resizes (a divider between panes, the side panel's included, or the chat
 * list's edge) for the server's debug log: how smoothly the desktop window or a browser follows a resize, on the
 * machine it runs on (a test machine's headless WebKit cannot say how the desktop window feels). With a pointer only:
 * a phone resizes nothing by dragging. Returns the function that stops it.
 */
export function traceDrags(report: (trace: ClientTraceReport) => void): () => void {
  if (window.matchMedia("(pointer: coarse)").matches) return () => {};
  const tags = clientTags();
  let sent = 0;
  let lastReport = Number.NEGATIVE_INFINITY;
  const onDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const edge = edgeOf(event.target);
    if (edge === null) return;
    const started = performance.now();
    let moves = 0;
    const frames = watchFrames();
    const onMove = (): void => {
      moves += 1;
    };
    const end = (): void => {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerup", end, true);
      document.removeEventListener("pointercancel", end, true);
      const stats = frames.stop();
      const now = performance.now();
      if (moves < LEAST_MOVES || sent >= MOST_REPORTS || now - lastReport < APART_MS) return;
      sent += 1;
      lastReport = now;
      report({
        marks: { ...frameMarks(stats), moves, drag_ms: Math.round(now - started) },
        gaps: [],
        supported: ["drag", edge, ...tags],
      });
    };
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerup", end, true);
    document.addEventListener("pointercancel", end, true);
  };
  document.addEventListener("pointerdown", onDown, true);
  return () => document.removeEventListener("pointerdown", onDown, true);
}
