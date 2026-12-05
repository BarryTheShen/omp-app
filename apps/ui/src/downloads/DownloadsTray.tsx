import { type ReactNode, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { sizeText } from "../panels/files/transfer";
import { type DownloadRow, downloads } from "./store";

/**
 * The page's downloads while they run and how they ended (`store.ts`): each with its name, a bar and its size so far,
 * and Cancel; then Saved to … with Show in folder (desktop app), Shared, Handed to the browser, or why it failed.
 */
export function DownloadsTray(): ReactNode {
  const rows = useSyncExternalStore(downloads.subscribe, downloads.snapshot);
  if (rows.length === 0) return null;
  return (
    <section
      aria-label="Downloads"
      className="fixed bottom-4 left-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 rounded-lg border border-l2 bg-card p-3 text-sm text-t1 shadow-lg max-sm:top-[calc(env(safe-area-inset-top)+3.75rem)] max-sm:bottom-auto"
    >
      {rows.map((row) => (
        <DownloadLine key={row.id} row={row} />
      ))}
    </section>
  );
}

function DownloadLine({ row }: { readonly row: DownloadRow }): ReactNode {
  const percent = row.size === 0 ? null : Math.round((100 * row.got) / row.size);
  return (
    <div role={row.state === "failed" ? "alert" : "status"} className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium" title={row.name}>
          {row.name}
        </span>
        {row.state === "running" && (
          <Button size="sm" variant="ghost" onClick={() => downloads.cancel(row.id)}>
            Cancel
          </Button>
        )}
        {row.state === "saved" && (
          <Button size="sm" variant="ghost" onClick={() => downloads.show(row.id)}>
            Show in folder
          </Button>
        )}
        {row.state !== "running" && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Dismiss ${row.name}`}
            onClick={() => downloads.dismiss(row.id)}
          >
            ✕
          </Button>
        )}
      </div>
      {row.state === "running" && (
        <>
          <div
            role="progressbar"
            aria-label={`Downloading ${row.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            {...(percent === null ? {} : { "aria-valuenow": percent })}
            className="h-1.5 overflow-hidden rounded-full bg-l2"
          >
            <div
              className={`h-full rounded-full bg-accent ${percent === null ? "w-1/3 animate-pulse" : "transition-[width] duration-200"}`}
              style={percent === null ? undefined : { width: `${percent}%` }}
            />
          </div>
          <p className="text-xs text-t3">
            {row.size === 0
              ? "Starting…"
              : `${sizeText(row.got)} of ${sizeText(row.size)} (${percent} %)`}
          </p>
        </>
      )}
      {row.state !== "running" && <p className="text-xs text-t3">{endText(row)}</p>}
    </div>
  );
}

function endText(row: DownloadRow): string {
  switch (row.state) {
    case "saved":
      return `Saved to ${row.detail ?? "your Downloads folder"}`;
    case "shared":
      return "Downloaded: offered in the share sheet";
    case "browser":
      return `${sizeText(row.size)}: your browser's downloads show it`;
    case "cancelled":
      return "Cancelled";
    case "failed":
      return `Not downloaded: ${row.detail ?? "the download failed"}`;
    default:
      return "";
  }
}
