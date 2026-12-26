import { type ReactNode } from "react";
/** A PDF's bytes, read as PDF.js asks for them: its size, and any part of it. */
export interface PdfSource {
    readonly size: number;
    readonly read: (begin: number, end: number) => Promise<Uint8Array>;
}
/** A workbook's sheet: its name, and its first and last page. */
export interface PdfSheet {
    readonly name: string;
    readonly from: number;
    readonly to: number;
}
/**
 * A PDF drawn by the app with PDF.js (#2785), the same in every window: the desktop window showed a frame with the
 * file blank, and iOS shows no PDF inside a page. Each page is a canvas as wide as the panel, drawn when it comes
 * near the view; until then it holds its place at the first page's shape. A drawn page is drawn again when the panel
 * grows or the screen's density changes (zoom, another screen): one drawn for a narrower panel was stretched, blurred.
 * PDF.js reads only the parts of the file it needs, as it needs them: the file's index and the pages drawn, so the
 * first page of a large PDF shows after a few reads, not after the whole file came over the link.
 */
export default function PdfView({ source, name, onSheets, sheet, onFailed, }: {
    readonly source: PdfSource;
    readonly name: string;
    /** For a workbook's PDF: hears its sheets, and shows one at a time, `sheet`, in its own size. */
    readonly onSheets?: (sheets: readonly PdfSheet[]) => void;
    readonly sheet?: PdfSheet;
    /** PDF.js could not read or draw it: the viewer offers Open and Download instead. */
    readonly onFailed: (reason: string) => void;
}): ReactNode;
