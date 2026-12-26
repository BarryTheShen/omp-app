import type { AppClient } from "@omp-app/client";
import { type WorkspaceRelativePath } from "@omp-app/contracts";
import { type ReactNode } from "react";
import type { FileToOpen } from "./filePaneParams";
/**
 * CodeMirror loads only when the Files panel shows or a text viewer opens (#2782: the main script stays small); the panel
 * preloads it, so that the first file opens in it at once (`loadable`).
 */
export declare const codeEditor: {
    readonly Component: (props: import("./CodeEditor").CodeEditorProps) => ReactNode;
    readonly preload: () => Promise<import("react").ComponentType<import("./CodeEditor").CodeEditorProps>>;
};
/** A change on disk to the open file, told by the Files panel; `at` tells the same change twice apart. */
export interface DiskChange {
    readonly change: "created" | "modified" | "deleted";
    readonly at: number;
}
export interface FileViewerProps extends FileToOpen {
    readonly client: AppClient;
    readonly change: DiskChange | null;
    readonly onClose: () => void;
    readonly onOpenAsTab?: () => void;
    /** Hears whether the open file has edits not saved. */
    readonly onDirtyChange?: (dirty: boolean) => void;
    /** A copy was saved beside the file (Save as copy). */
    readonly onCopySaved?: (copy: WorkspaceRelativePath) => void;
    /** For an HTML file: sharing it as a page, and opening it in the browser (#2788). */
    readonly pageShare?: ReactNode;
    /**
     * Shown in a pane whose tab names the file and closes it: the header keeps only its actions, so the name and the
     * close button do not show twice (the pane's tab says "· edited" too).
     */
    readonly tabbed?: boolean;
}
/**
 * The Files panel's viewer (#2782): a file shown by its type, text edited and saved against the hash it was opened
 * with. A conflict stops and asks; a change on disk reloads an unedited file in place and puts a banner over an
 * edited one; unsaved edits are kept and come back.
 */
export declare function FileViewer({ client, folder, path, readOnly, change, onClose, onOpenAsTab, onDirtyChange, onCopySaved, pageShare, tabbed, }: FileViewerProps): ReactNode;
