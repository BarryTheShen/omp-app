import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { cn } from "cn";
import { type ReactNode, Suspense, useCallback, useMemo, useState } from "react";
import { Boundary } from "../../Boundary";
import { loadable } from "../../loadable";
import { useWaitProbe } from "../../perf/waits";
import { useSidewaysRow } from "../../sidewaysRow";
import { useAnswer } from "./answer";
import { NotShown, SaidLate } from "./NotShown";
import type { PdfSheet, PdfSource } from "./PdfView";
import { fromBase64, readRange } from "./transfer";

/** PDF.js loads only when a PDF is shown (#2785). */
export const { Component: PdfView } = loadable("pdf", () =>
  import("./PdfView").then((module) => module.default),
);

const WHY_NOT = {
  office:
    "Word, PowerPoint and Excel files are shown with LibreOffice, which is not installed on the app's computer.",
  wall: "Word, PowerPoint and Excel files are shown only when the app's computer runs Linux and has bubblewrap installed.",
  unreadable: "LibreOffice could not read this file: it may be damaged, or have a password.",
  too_long: "LibreOffice took longer than a minute over this file, so it was stopped.",
  too_large: "This file is larger than 50 MB, too large to make pages of.",
} as const;

/** A Word, PowerPoint or Excel file as pages: the server makes a PDF of it, which is drawn as any PDF is. */
export function PagesView({
  client,
  folder,
  path,
  name,
  sheets: isWorkbook,
  onDownload,
}: {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
  readonly name: string;
  /** A workbook: its sheets are named in a row above, and shown one at a time. */
  readonly sheets: boolean;
  readonly onDownload: () => void;
}): ReactNode {
  const files = useMemo(() => client.port(WorkspaceFilesPort), [client]);
  const ask = useCallback(() => files.pages({ folder, path }), [files, folder, path]);
  // It also fails later, when the PDF cannot be drawn.
  const { answer: made, failure, setFailure } = useAnswer(ask);
  const [sheets, setSheets] = useState<readonly PdfSheet[]>([]);
  const [shown, setShown] = useState(0);
  useWaitProbe(client, "files: pages", made === null && failure === null, "files");

  const source = useMemo((): PdfSource | null => {
    if (made?.state !== "ready") return null;
    const { pages, size } = made;
    return {
      size,
      read: (begin, end) =>
        readRange(begin, end, async (offset, length) =>
          fromBase64((await files.readPages({ pages, offset, length })).bytes),
        ),
    };
  }, [made, files]);

  if (failure !== null)
    return <NotShown why={`Could not show its pages: ${failure}`} onDownload={onDownload} />;
  if (made === null) return <SaidLate>Making pages of it…</SaidLate>;
  if (made.state !== "ready")
    return (
      <NotShown
        why={WHY_NOT[made.state === "missing" ? made.program : made.reason]}
        onDownload={onDownload}
      />
    );
  return (
    <div className="flex h-full flex-col">
      {sheets.length > 0 && <SheetRow sheets={sheets} shown={shown} onShow={setShown} />}
      <div className="min-h-0 flex-1 overflow-auto">
        {source !== null && (
          <Boundary>
            <Suspense fallback={<p className="p-3 text-sm text-t3">Drawing the pages…</p>}>
              <PdfView
                source={source}
                name={name}
                onSheets={isWorkbook ? setSheets : undefined}
                sheet={sheets[shown]}
                onFailed={setFailure}
              />
            </Suspense>
          </Boundary>
        )}
      </div>
    </div>
  );
}

/** A workbook's sheets by name. */
function SheetRow({
  sheets,
  shown,
  onShow,
}: {
  readonly sheets: readonly PdfSheet[];
  readonly shown: number;
  readonly onShow: (sheet: number) => void;
}): ReactNode {
  const row = useSidewaysRow(shown);
  return (
    <div
      ref={row}
      role="tablist"
      aria-label="Sheets"
      className="row-scroll flex shrink-0 gap-1 border-b border-l2 px-2 py-1"
    >
      {sheets.map((sheet, index) => (
        <button
          key={sheet.name}
          type="button"
          role="tab"
          aria-selected={index === shown}
          className={cn(
            "h-7 max-w-48 shrink-0 truncate rounded-md px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:h-11 max-sm:text-sm",
            index === shown ? "bg-l2 font-medium text-t1" : "text-t2 hover:bg-l1 hover:text-t1",
          )}
          onClick={() => onShow(index)}
        >
          {sheet.name}
        </button>
      ))}
    </div>
  );
}
