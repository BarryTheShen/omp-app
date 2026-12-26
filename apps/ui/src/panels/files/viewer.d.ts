/**
 * Which viewer opens a file in the Files panel (#2782), from the media type the server names and the file's size. The
 * limits are the issue's: text editable up to 2 MiB, read-only to 20 MiB (the first 2 MiB, then Load all), past that
 * download only; images to 50 MiB; PDF, audio and video to 100 MiB; HTML to 5 MiB. A file of unknown type up to
 * 2 MiB is tried as text, and shown as text only when it is valid UTF-8.
 */
export type ViewerKind = "text" | "markdown" | "html" | "image" | "pdf" | "audio" | "video" | "other";
export interface ViewerChoice {
    readonly kind: ViewerKind;
    /** Text that can be edited and saved. */
    readonly editable: boolean;
    /** Only the first `TEXT_EDIT_BYTES` are read at first; Load all reads the rest. */
    readonly partial: boolean;
    /** A file of unknown type, shown as text only if it decodes as UTF-8. */
    readonly sniff: boolean;
}
export declare const TEXT_EDIT_BYTES: number;
export declare const TEXT_VIEW_BYTES: number;
export declare const IMAGE_BYTES: number;
export declare const MEDIA_BYTES: number;
export declare const HTML_BYTES: number;
export declare function chooseViewer(mediaType: string, size: number): ViewerChoice;
/** The web panel's own kinds, beside those it shares with the phone (which shows such files with iOS's viewers). */
export interface PanelChoice extends Omit<ViewerChoice, "kind"> {
    readonly kind: ViewerKind | "pages" | "archive" | "table" | "notebook";
}
/** Whether a table's fields are apart by tabs, not commas. */
export declare const isTabbed: (path: string) => boolean;
/** Whether it is a workbook, whose pages are its sheets. */
export declare const isSheets: (path: string) => boolean;
/** Which viewer the web panel opens a file in; `can`: what its server does for it. */
export declare function choosePanelViewer(path: string, { mediaType, size }: {
    readonly mediaType: string;
    readonly size: number;
}, can: {
    readonly pages: boolean;
    readonly archives: boolean;
}): PanelChoice;
/** Text from bytes when they are valid UTF-8; null when they are not (a binary file). `partial`: a letter may be cut. */
export declare function decodeText(bytes: Uint8Array, partial?: boolean): string | null;
