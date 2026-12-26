import type { WorkspaceArchiveEntry } from "@omp-app/contracts";
/** A folder or file inside an archive. */
export interface ArchiveNode {
    readonly name: string;
    /** Its place from the archive's top, with `/` between: only a key, no path of this computer. */
    readonly path: string;
    /** Of a folder, all that is in it. */
    size: number;
    modifiedMs: number | undefined;
    /** What a folder holds, folders first; null for a file. */
    readonly children: ArchiveNode[] | null;
}
/** An archive's names as folders: many archives name only their files, whose folders are then made up from the names. */
export declare function archiveTree(entries: readonly WorkspaceArchiveEntry[]): readonly ArchiveNode[];
export interface ArchiveRow {
    readonly node: ArchiveNode;
    readonly depth: number;
}
/** The rows on the screen: what is at the top, and in each folder that is open. */
export declare function archiveRows(nodes: readonly ArchiveNode[], open: ReadonlySet<string>, depth?: number): readonly ArchiveRow[];
/** The folders open at first: one that is alone at its place, as most archives have all in one. */
export declare function openAtFirst(top: readonly ArchiveNode[]): ReadonlySet<string>;
