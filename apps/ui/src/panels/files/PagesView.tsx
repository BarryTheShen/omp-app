import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  WorkspaceFilesPort,
  type WorkspacePagesResult,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { cn } from "cn";
import { type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Boundary } from "../../Boundary";
import { useLate } from "../../late";
import { loadable } from "../../loadable";
import { useWaitProbe } from "../../perf/waits";
import { useSidewaysRow } from "../../sidewaysRow";
import { NotShown } from "./NotShown";
import type { PdfSheet, PdfSource } from "./PdfView";
import { fromBase64, readRange } from "./transfer";

/** PDF.js loads only when a PDF is shown (#2785). */
export const { Component: PdfView } = loadable("pdf", () =>
  import("./PdfView").then((module) => module.default),
);

/** How long pages may take before the panel says that they are being made: kept ones are there sooner. */
const SAID_AFTER_MS = 300;
/** Room left over a sheet that was gone to, where the zoom's bar stands. */
const ABOVE_SHEET_PX = 48;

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
  /** A workbook: its pages are sheets, named in a row above them. */
  readonly sheets: boolean;
  readonly onDownload: () => void;
}): ReactNode {
  const files = useMemo(() => client.port(WorkspaceFilesPort), [client]);
  const [made, setMade] = useState<WorkspacePagesResult | null>(null);
  /** What went wrong on the way: the line, or a PDF that could not be drawn. */
  const [failure, setFailure] = useState<string | null>(null);
  const [sheets, setSheets] = useState<readonly PdfSheet[]>([]);
  const scroller = useRef<HTMLDivElement>(null);
  useWaitProbe(client, "files: pages", made === null && failure === null, "files");

  useEffect(() => {
    let live = true;
    files.pages({ folder, path }).then(
      (result) => live && setMade(result),
      (error: unknown) =>
        live && setFailure(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      live = false;
    };
  }, [files, folder, path]);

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
  if (made === null) return <Making />;
  if (made.state !== "ready")
    return (
      <NotShown
        why={WHY_NOT[made.state === "missing" ? made.program : made.reason]}
        onDownload={onDownload}
      />
    );
  return (
    <div className="flex h-full flex-col">
      {sheets.length > 0 && <SheetRow sheets={sheets} scroller={scroller} />}
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        {source !== null && (
          <Boundary>
            <Suspense fallback={<p className="p-3 text-sm text-t3">Drawing the pages…</p>}>
              <PdfView
                source={source}
                name={name}
                onSheets={isWorkbook ? setSheets : undefined}
                onFailed={setFailure}
              />
            </Suspense>
          </Boundary>
        )}
      </div>
    </div>
  );
}

function Making(): ReactNode {
  return useLate(SAID_AFTER_MS) ? (
    <p role="status" className="p-3 text-sm text-t3">
      Making pages of it…
    </p>
  ) : null;
}

/** A workbook's sheets by name; a press goes to that one, and the one in view is marked. */
function SheetRow({
  sheets,
  scroller,
}: {
  readonly sheets: readonly PdfSheet[];
  readonly scroller: { readonly current: HTMLDivElement | null };
}): ReactNode {
  const [shown, setShown] = useState(0);
  const row = useSidewaysRow(shown);
  const placeOf = (sheet: PdfSheet) =>
    scroller.current?.querySelector(`[data-page="${sheet.page}"]`)?.getBoundingClientRect();

  // biome-ignore lint/correctness/useExhaustiveDependencies: the places are looked up as it scrolls
  useEffect(() => {
    const view = scroller.current;
    if (view === null) return;
    const onScroll = () => {
      const box = view.getBoundingClientRect();
      const atEnd = view.scrollTop + view.clientHeight >= view.scrollHeight - 1;
      setShown((before) => {
        // The last sheets may be too short to reach the top: one gone to stays marked while it is in view.
        const place = sheets[before] && placeOf(sheets[before]);
        if (atEnd && place && place.bottom > box.top && place.top < box.bottom) return before;
        return Math.max(
          0,
          sheets.findLastIndex(
            (sheet) =>
              (placeOf(sheet)?.top ?? Number.POSITIVE_INFINITY) <= box.top + ABOVE_SHEET_PX + 1,
          ),
        );
      });
    };
    view.addEventListener("scroll", onScroll, { passive: true });
    return () => view.removeEventListener("scroll", onScroll);
  }, [sheets, scroller]);

  const goTo = (index: number, sheet: PdfSheet) => {
    const view = scroller.current;
    const place = placeOf(sheet);
    if (view === null || place === undefined) return;
    setShown(index);
    view.scrollBy({ top: place.top - view.getBoundingClientRect().top - ABOVE_SHEET_PX });
  };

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
          onClick={() => goTo(index, sheet)}
        >
          {sheet.name}
        </button>
      ))}
    </div>
  );
}
