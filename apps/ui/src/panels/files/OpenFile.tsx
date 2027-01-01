import type { AppClient } from "@omp-app/client";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PlaceStore } from "../../place/placeStore";
import type { FileOver } from "../../place/places";
import { type DiskChange, FileViewer } from "./FileViewer";
import { baseName } from "./names";
import { PageShare } from "./PageShare";
import { watchHub } from "./watchHub";

/**
 * A file over the room of what is in the middle, in the Files panel's viewer, for wide reading and editing. It watches
 * its own file. Its × and Esc close it; every way out of it asks first while it has edits not saved.
 */
export function OpenFile({
  client,
  file: { folder, path, readOnly = false },
  places,
}: {
  readonly client: AppClient;
  readonly file: FileOver;
  readonly places: PlaceStore;
}): ReactNode {
  const [change, setChange] = useState<DiskChange | null>(null);
  const [dirty, setDirty] = useState(false);
  /** The way out that waits for the answer, while it is asked. */
  const [leaving, setLeaving] = useState<{ readonly go: () => void } | null>(null);
  const root = useRef<HTMLDivElement | null>(null);

  useEffect(
    () => (dirty ? places.askFirst((go) => setLeaving({ go })) : undefined),
    [places, dirty],
  );
  // The keys go to the file, as they went to the message box of the chat it lies over.
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    const hub = watchHub(client, folder);
    const wants = {};
    hub.want(wants, [path]);
    const stop = hub.listen((event) => {
      if (event.path === path) setChange({ change: event.change, at: Date.now() });
    });
    return () => {
      stop();
      hub.want(wants, []);
    };
  }, [client, folder, path]);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Esc closes the file from anywhere in it, as its × does
    <div
      ref={root}
      tabIndex={-1}
      className="absolute inset-0 outline-none"
      onKeyDown={(event) => {
        // The editor's own Esc (its search closes) is taken by then; one in a dialog or menu of the file is not in here.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        places.closeFile();
      }}
    >
      <FileViewer
        client={client}
        folder={folder}
        path={path}
        readOnly={readOnly}
        change={change}
        onDirtyChange={setDirty}
        onClose={() => places.closeFile()}
        pageShare={readOnly ? undefined : <PageShare client={client} folder={folder} path={path} />}
      />
      <Dialog open={leaving !== null} onOpenChange={() => setLeaving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close without saving?</DialogTitle>
            <DialogDescription>
              Your edits to {baseName(path)} are not saved to the file. They are restored when you
              open the file here again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setLeaving(null)}>
              Keep editing
            </Button>
            <Button variant="destructive" onClick={() => leaving?.go()}>
              Close without saving
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
