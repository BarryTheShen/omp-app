import type { AppClient } from "@omp-app/client";
import { type FolderPath, type WorkspaceRelativePath } from "@omp-app/contracts";
import { type ReactNode } from "react";
import type { PdfSheet, PdfSource } from "./PdfView";
/** PDF.js loads only when a PDF is shown (#2785). */
export declare const PdfView: (props: {
    readonly source: PdfSource;
    readonly name: string;
    readonly onSheets?: (sheets: readonly PdfSheet[]) => void;
    readonly sheet?: PdfSheet;
    readonly onFailed: (reason: string) => void;
}) => ReactNode;
/** A Word, PowerPoint or Excel file as pages: the server makes a PDF of it, which is drawn as any PDF is. */
export declare function PagesView({ client, folder, path, name, sheets: isWorkbook, onDownload, }: {
    readonly client: AppClient;
    readonly folder: FolderPath;
    readonly path: WorkspaceRelativePath;
    readonly name: string;
    /** A workbook: its sheets are named in a row above, and shown one at a time. */
    readonly sheets: boolean;
    readonly onDownload: () => void;
}): ReactNode;
