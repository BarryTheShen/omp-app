import type { AppClient } from "@omp-app/client";
import { type FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { type ReactNode } from "react";
import type { FileToOpen } from "../panels/files/filePaneParams";
/**
 * The app's one way of following links in rendered text (the chat's replies, Workbench, questions, plans, previews,
 * lite): the Markdown engine (`vendor/…/Markdown.tsx`) renders every text the same way, and what a click on a file link
 * does comes from here. A place of the app says only which folder its text belongs to (`LinkPlace`); how a file opens
 * comes from the nearest `FileOpenerScope` (beside the chat in the full app; over the screen on a phone, in lite and
 * wherever no part opens it its own way); a link that cannot open says why, never nothing. Web links open in a new tab,
 * `#section` links scroll their own text (the Markdown engine itself).
 */
export interface FileOpener {
    /** The connection the files are read over. */
    readonly client: AppClient;
    /** Opens a file: as a pane beside the place, or over the screen; `back` names where its Back returns. */
    readonly open: (file: FileToOpen, back: string) => void;
    /** Says why a link was not followed, for a moment. */
    readonly say: (text: string) => void;
    /** Loads the small ones of the files a text on the screen links to; returns what lets go of them. */
    readonly ahead: (folder: FolderPath, paths: readonly WorkspaceRelativePath[]) => () => void;
}
/** A file of the chat's folder that a text names, and the connection it is read over. */
export interface NamedFile {
    readonly client: AppClient;
    readonly folder: FolderPath;
    readonly path: WorkspaceRelativePath;
}
/** The file a link here names, for a text that shows it (`TextPicture`); null for one outside the folder. */
export declare function useNamedFile(href: string): NamedFile | null;
/**
 * The root of the engine, once for the app (and once in lite): files open over the screen in the app's file dialog
 * unless a part opens them its own way, and a link that cannot open says so at the foot of the window.
 */
export declare function LinkEngine({ client, children, }: {
    readonly client: AppClient;
    readonly children: ReactNode;
}): ReactNode;
/**
 * A part of the app that opens files its own way (a chat's pane beside itself, the side panel as a tab); `open` null
 * keeps the way of the part around it. Refusals are said as around it.
 */
export declare function FileOpenerScope({ open, children, }: {
    readonly open: ((file: FileToOpen) => void) | null;
    readonly children: ReactNode;
}): ReactNode;
/**
 * The folder the text inside belongs to (a chat's, a thread's chat's), and where its relative links start (`from`: a
 * Markdown file's own folder; the folder itself by default). Null: no folder, so a file link says it cannot open.
 * `back`: what a file opened over the screen from here calls going back (its Back button: "Chat"); the place around's
 * when not given. `readOnly`: the files its links open are only looked at (a message's file that links to another).
 */
export declare function LinkPlace({ folder, from, back, readOnly, children, }: {
    readonly folder: FolderPath | null;
    readonly from?: string;
    readonly back?: string;
    readonly readOnly?: boolean;
    readonly children: ReactNode;
}): ReactNode;
/**
 * Opens the files of messages (attached to one in the box, sent, or waiting in the queue) by their names, to look at,
 * from the folder of the messages' chat, which `folder` asks the server for; null: there is none, and nothing opens.
 */
export declare function useMessageFiles(folder: (() => Promise<FolderPath>) | null | undefined): {
    readonly open: ((name: string) => void) | undefined;
    /** The file pressed last, while its folder is asked for. */
    readonly opening: string | null;
};
/** What the engine does with a file link here, for a place that follows a link outside rendered text. */
export declare function useFileLink(): (href: string) => void;
