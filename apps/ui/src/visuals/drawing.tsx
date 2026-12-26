import type { VisualFence } from "@omp-app/visuals";
import { type ReactNode, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { FigureDrawing } from "@/vendor/collab-web/components/transcript/Markdown";
import { Boundary } from "../Boundary";
import { TextPicture } from "../links/TextPicture";
import { Figure, SourceBlock } from "./Figure";
import { notePlaceholder, stageCharts } from "./live";

/** A figure in the page, which opens large in the page's viewer: the diagram as big as the screen allows, its source. */
function PageFigure({ fence, streaming }: { fence: VisualFence; streaming: boolean }): ReactNode {
  const [open, setOpen] = useState<{ src: string; label: string; source: string } | null>(null);
  return (
    <>
      {/* What a figure draws is the model's: one that fails takes its own place with it, not the chat's. */}
      <Boundary>
        <Figure fence={fence} streaming={streaming} onOpen={setOpen} />
      </Boundary>
      <Dialog
        open={open !== null}
        onOpenChange={(next) => {
          if (!next) setOpen(null);
        }}
      >
        {open !== null && (
          <DialogContent className="vf-viewer sm:max-w-[min(96vw,1100px)]">
            <DialogTitle>{open.label}</DialogTitle>
            <div className="vf-viewer-figure">
              <img src={open.src} alt={open.label} />
            </div>
            <SourceBlock source={open.source} />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

/** How replies' figures are drawn in this app (given to the transcript's Markdown at the page's root). */
export const FIGURE_DRAWING: FigureDrawing = {
  Figure: PageFigure,
  Picture: TextPicture,
  chartsDrawn: stageCharts,
  chartPending: () => notePlaceholder("chart", ""),
};
