import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { ToolResultImage } from "../vendor/collab-web/tool-render/types";

/**
 * A result image full size over the lite view: the frame a side panel gives the view usually may not open a window, so
 * the image opens on the page itself, as large as the panel allows. Esc, the ✕ or a click outside closes it.
 */
export function ImageDialog({
  image,
  onClose,
}: {
  readonly image: ToolResultImage | null;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <Dialog open={image !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[calc(100%-1rem)] p-2 sm:max-w-[calc(100%-1rem)]">
        <DialogTitle className="sr-only">Image</DialogTitle>
        {image !== null && (
          <img
            className="max-h-[calc(100dvh-4rem)] w-full rounded-md object-contain"
            src={`data:${image.mimeType};base64,${image.data}`}
            alt="Tool result, full size"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
