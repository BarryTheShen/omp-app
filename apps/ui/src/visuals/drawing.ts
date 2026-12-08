import type { FigureDrawing } from "@/vendor/collab-web/components/transcript/Markdown";
import { Figure } from "./Figure";
import { notePlaceholder, stageCharts } from "./live";

/** How replies' figures are drawn in this app (given to the transcript's Markdown at the page's root). */
export const FIGURE_DRAWING: FigureDrawing = {
  Figure,
  chartsDrawn: stageCharts,
  chartPending: () => notePlaceholder("chart", ""),
};
