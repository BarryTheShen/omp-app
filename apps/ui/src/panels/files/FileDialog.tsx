import type { AppClient } from "@omp-app/client";
import { ChevronLeft } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FileOver } from "../../place/places";
import { FileViewer } from "./FileViewer";
import { baseName } from "./names";

/**
 * A file of the folder over the whole screen (#17), as a phone's Files panel shows one: a reply's link to a file opens
 * it here on a phone, as a press on a message's file does, read over the app's own connection. Closing with unsaved edits asks first.
 */
export function FileDialog({
  client,
  folder,
  path,
  readOnly,
  back,
  onClose,
}: FileOver & {
  readonly client: AppClient;
  /** Where the back button returns to. */
  readonly back: string;
  readonly onClose: () => void;
}): ReactNode {
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);
  const close = (): void => (dirty ? setAsking(true) : onClose());
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {/* No pinch-zoom of the screen here: zoomed, Back left the screen and nothing brought it back (a PDF zooms itself). */}
      <DialogContent
        showCloseButton={false}
        className="fixed inset-0 flex h-full max-h-none w-full max-w-none touch-pan-x touch-pan-y flex-col gap-0 overflow-hidden rounded-none p-0 pt-(--safe-top) pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{baseName(path)}</DialogTitle>
        <Button
          variant="ghost"
          className="h-11 shrink-0 justify-start gap-1 self-start px-2 text-t2"
          onClick={close}
        >
          <ChevronLeft /> {back}
        </Button>
        <div className="min-h-0 flex-1">
          {/* A link in the file opens the next one here: what is still on its way for this one must not show in its place. */}
          <FileViewer
            key={`${folder}\n${path}`}
            client={client}
            folder={folder}
            path={path}
            readOnly={readOnly}
            change={null}
            onDirtyChange={setDirty}
            onClose={close}
          />
        </div>
      </DialogContent>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close without saving?</DialogTitle>
            <DialogDescription>Your edits to {baseName(path)} are not saved.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" className="h-11" onClick={() => setAsking(false)}>
              Keep editing
            </Button>
            <Button variant="destructive" className="h-11" onClick={onClose}>
              Close without saving
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
