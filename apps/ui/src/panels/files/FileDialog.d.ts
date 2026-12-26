import type { AppClient } from "@omp-app/client";
import { type ReactNode } from "react";
import type { FileToOpen } from "./filePaneParams";
/**
 * A file of the folder over the whole screen (#17), as a phone's Files panel shows one: a reply's link to a file opens
 * it here on a phone, as a press on a message's file does, read over the app's own connection. Closing with unsaved edits asks first.
 */
export declare function FileDialog({ client, folder, path, readOnly, back, onClose, }: FileToOpen & {
    readonly client: AppClient;
    /** Where the back button returns to. */
    readonly back: string;
    readonly onClose: () => void;
}): ReactNode;
