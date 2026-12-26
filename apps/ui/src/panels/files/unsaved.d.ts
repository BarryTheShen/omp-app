import type { FileHash } from "@omp-app/contracts";
export interface Unsaved {
    readonly text: string;
    readonly hash: FileHash | null;
}
/** What an open file's editor holds. */
export interface Edited {
    /**
     * The file is read whole and its kept edits were looked for: only then is an editor without edits a reason to drop
     * the kept ones. A file still on its way over a slow line has none to show yet.
     */
    readonly known: boolean;
    readonly dirty: boolean;
    readonly mine: string;
    readonly baseHash: FileHash | null;
}
export declare const unsavedKey: (folder: string, path: string) => string;
export declare const keptEdits: (key: string) => Promise<Unsaved | undefined>;
export declare const forgetEdits: (key: string) => Promise<void>;
/** Keeps what `now` says is typed, every 2 seconds and once more at the end, until the returned function is called. */
export declare function keepEdits(key: string, now: () => Edited): () => void;
