import { type ReactNode, useCallback, useState } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { OpenImageContext, openImage, opensInWindow } from "../vendor/collab-web/tool-render/parts";
import type { ToolResultImage } from "../vendor/collab-web/tool-render/types";

/** Opens the images below it full size: a plain picture in a window of its own, any other over the page. */
export function ImageOpening({ children }: { readonly children: ReactNode }): ReactNode {
  const [image, setImage] = useState<ToolResultImage | null>(null);
  const open = useCallback((asked: ToolResultImage) => {
    if (opensInWindow(asked)) openImage(asked);
    else setImage(asked);
  }, []);
  return (
    <OpenImageContext value={open}>
      {children}
      <ImageDialog image={image} onClose={() => setImage(null)} />
    </OpenImageContext>
  );
}

/**
 * A result image full size over the page: in the lite view every one, as the frame a side panel gives it usually may not
 * open a window; in the app those that may have none (`opensInWindow`). As large as the page allows; Esc, the ✕ or a
 * click outside closes it.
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
