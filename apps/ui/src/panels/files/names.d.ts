/** Names the Files panel gives (#2782): a second copy beside a taken name, and a save that met a conflict. */
/** "Keep both": the first `name (n).ext` not taken. */
export declare function keepBothName(name: string, taken: ReadonlySet<string>): string;
/** "Save as copy" after a conflict: `name (conflict YYYY-MM-DD HHMM).ext`, in the reader's own time. */
export declare function conflictCopyName(name: string, at: Date): string;
/** A path's last part. */
export declare function baseName(path: string): string;
/** A path's directory, `""` for the folder itself. */
export declare function parentOf(path: string): string;
/** `name` in `directory` (`""` is the folder itself). */
export declare function childPath(directory: string, name: string): string;
