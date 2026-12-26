/**
 * The pictures of chats' folders that text names by their path (`TextPicture`). One longer than what comes with the
 * answer about its file is downloaded by the server's link: on a connection of its own, so what the person asks for
 * meanwhile does not wait behind it, and one after the other. Each stays in the browser's own store with its size: seen
 * once, it shows at once the next time, in a box of the right height, and is only asked about whether it is still the
 * same. The phone's: `apps/native/src/pictures.ts`.
 */
import type { AppClient } from "@omp-app/client";
import { type FolderPath, type WorkspaceRelativePath, type WorkspaceStatResult } from "@omp-app/contracts";
/** A picture's size in its own pixels. */
export interface PictureSize {
    readonly width: number;
    readonly height: number;
}
/** The size of the picture shown there last. */
export declare const sizeOf: (folder: FolderPath, path: WorkspaceRelativePath) => PictureSize | null;
/** The picture as it was shown last, when this page still has it. */
export declare const pictureReady: (folder: FolderPath, path: WorkspaceRelativePath) => string | null;
/** The picture as it was shown last, from the browser's store; null when it is not there. */
export declare function pictureKept(folder: FolderPath, path: WorkspaceRelativePath): Promise<string | null>;
/** The picture's file as it was shown last, for the viewer a click on it opens. */
export declare function pictureFile(folder: FolderPath, path: WorkspaceRelativePath): Promise<{
    readonly stat: WorkspaceStatResult;
    readonly whole: Uint8Array;
} | null>;
/** The picture as the folder has it now, loaded unless the browser has that very version. */
export declare function pictureNow(client: AppClient, folder: FolderPath, path: WorkspaceRelativePath): Promise<string>;
