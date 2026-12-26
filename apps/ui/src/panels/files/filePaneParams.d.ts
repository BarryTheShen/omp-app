import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import type { DockviewApi } from "dockview-react";
/** A file for the viewer: where it is, and whether it is only looked at there. */
export interface FileToOpen {
    readonly folder: FolderPath;
    readonly path: WorkspaceRelativePath;
    /** A file of a message, as it was sent: no Edit, no Save. */
    readonly readOnly?: boolean;
}
/** A file opened as a pane of the workspace (#2782 Open as tab): `kind` tells it from a chat's pane. */
export interface FilePaneParams extends FileToOpen {
    readonly kind: "file";
}
/** The workspace's component name for a file pane. */
export declare const FILE_PANE_COMPONENT = "file";
/** A file pane's id: one pane per file and folder. */
export declare const filePaneId: (folder: FolderPath, path: WorkspaceRelativePath) => string;
/** Opens a file as a pane beside the pane `from`, or brings the one showing it already to the front. */
export declare function openFilePane(dock: DockviewApi, from: string, direction: "left" | "right", file: FileToOpen): void;
/** Whether a pane's parameters are a file pane's. */
export declare function isFilePane(params: unknown): params is FilePaneParams;
