import {
  type FolderPath,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import type { IDockviewPanelProps } from "dockview-react";
import { type ReactNode, use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FileOpenerScope } from "../../links/LinkEngine";
import { usePhone } from "../../phone";
import { guardPaneClose } from "../../workspace/paneGuard";
import { SidePaneContext } from "../SidePane";
import { type DiskChange, FileViewer } from "./FileViewer";
import { FILE_PANE_COMPONENT, type FilePaneParams, filePaneId } from "./filePaneParams";
import { baseName } from "./names";
import { PageShare } from "./PageShare";
import { watchHub } from "./watchHub";

/** The Files panel's viewer as a pane beside the chats, for wide editing; it watches its own file. */
export function FilePane({
  params,
  api,
  containerApi,
}: IDockviewPanelProps<FilePaneParams>): ReactNode {
  const host = use(SidePaneContext);
  const client = host?.client;
  const files = useMemo(() => client?.port(WorkspaceFilesPort), [client]);
  const [change, setChange] = useState<DiskChange | null>(null);
  const [dirty, setDirty] = useState(false);
  const [asking, setAsking] = useState(false);

  // The tab names the file (and says when it has edits not saved): the viewer inside shows only its actions.
  useEffect(() => {
    api.setTitle(`${baseName(params.path)}${dirty ? " · edited" : ""}`);
  }, [api, params.path, dirty]);
  // Its tab's ×, the close-pane key and the palette ask before edits not saved are lost.
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;
  useEffect(
    () =>
      guardPaneClose(api, () => {
        if (!dirtyNow.current) return true;
        setAsking(true);
        return false;
      }),
    [api],
  );

  useEffect(() => {
    if (client === undefined) return;
    const hub = watchHub(client, params.folder);
    hub.want(api, [params.path]);
    const stop = hub.listen((event) => {
      if (event.path === params.path) setChange({ change: event.change, at: Date.now() });
    });
    return () => {
      stop();
      hub.want(api, []);
    };
  }, [client, api, params.folder, params.path]);

  // A Markdown file's links open their files beside it, as a chat's do (the app's link engine); on a phone over it.
  const phone = usePhone();
  const openBeside = useCallback(
    (folder: FolderPath, path: WorkspaceRelativePath) => {
      const id = filePaneId(folder, path);
      const open = containerApi.getPanel(id);
      if (open !== undefined) {
        open.api.setActive();
        return;
      }
      containerApi.addPanel({
        id,
        component: FILE_PANE_COMPONENT,
        title: baseName(path),
        params: { kind: "file", folder, path } satisfies FilePaneParams,
        position: { referencePanel: api.id, direction: "right" },
      });
    },
    [containerApi, api.id],
  );

  if (files === undefined) return null;
  return (
    <FileOpenerScope open={phone ? null : openBeside}>
      <FileViewer
        files={files}
        folder={params.folder}
        path={params.path}
        change={change}
        onDirtyChange={setDirty}
        tabbed
        onClose={() => (dirty ? setAsking(true) : api.close())}
        pageShare={
          client !== undefined && (
            <PageShare client={client} folder={params.folder} path={params.path} />
          )
        }
      />
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close without saving?</DialogTitle>
            <DialogDescription>
              Your edits to {baseName(params.path)} are not saved.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              Keep editing
            </Button>
            <Button variant="destructive" onClick={() => api.close()}>
              Close it
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </FileOpenerScope>
  );
}
