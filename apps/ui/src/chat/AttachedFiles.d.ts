import type { FolderPath, SentFile } from "@omp-app/contracts";
import type { ReactNode } from "react";
/** The files a message names, one chip each; a press opens one in the app's viewer, where `folder` says they are. */
export declare function AttachedFiles({ files, folder, }: {
    readonly files: readonly SentFile[];
    readonly folder: (() => Promise<FolderPath>) | undefined;
}): ReactNode;
/** In the place of a file's size while its folder is asked for: that it opens, once that takes a while. */
export declare function Opening({ size }: {
    readonly size: string;
}): ReactNode;
