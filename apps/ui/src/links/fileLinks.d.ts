import { WorkspaceRelativePath } from "@omp-app/contracts";
/** What a reply's link to a file names (#17): a file of the chat's folder, or a place outside it. */
export type FileLink = {
    readonly kind: "file";
    readonly path: WorkspaceRelativePath;
} | {
    readonly kind: "outside";
    readonly path: string;
};
/**
 * The file a link names, in the chat's folder (#17): `file://` and percent escapes decoded; a `?query`, a `#fragment`
 * and a trailing `:line` or `:line:column` dropped; `.` and `..` resolved. A path that leaves the folder, an absolute one
 * elsewhere, or one from a home folder (`~`) is outside: a reply's links open only its chat's own files, as the Files
 * panel does, so no reply can lead a click anywhere else on the computer. Which links name files: `isFileHref`.
 * `from`: the folder, inside `folder`, that a relative link starts in (a Markdown file's own folder, for its links); the
 * root itself when empty.
 */
export declare function resolveFileLink(href: string, folder: string, from?: string): FileLink;
/** The files of the chat's folder that these links name. */
export declare function filesOf(hrefs: readonly string[], folder: string, from?: string): WorkspaceRelativePath[];
