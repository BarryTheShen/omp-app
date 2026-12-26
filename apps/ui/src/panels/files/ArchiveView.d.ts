import type { AppClient } from "@omp-app/client";
import { type FolderPath, type WorkspaceRelativePath } from "@omp-app/contracts";
import { type ReactNode } from "react";
/** What is inside a ZIP, TAR or TAR.GZ: the server reads its names, and nothing is unpacked. */
export declare function ArchiveView({ client, folder, path, name, onDownload, }: {
    readonly client: AppClient;
    readonly folder: FolderPath;
    readonly path: WorkspaceRelativePath;
    readonly name: string;
    readonly onDownload: () => void;
}): ReactNode;
