import { asSentence } from "@omp-app/contracts";
import { type ReactNode, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { sizeText } from "../panels/files/transfer";
import { type DownloadRow, downloads } from "./store";
import { TakenNames } from "./TakenNames";
import { type UploadRow, uploads } from "./uploads";

/**
 * The page's downloads (`store.ts`) and uploads (`uploads.ts`) while they run and how they ended: each with its name, a
 * bar and its size so far, and Cancel; then where it went, with Show in folder (desktop app), or why it failed, with
 * what can be done about it.
 */
export function DownloadsTray(): ReactNode {
  const down = useSyncExternalStore(downloads.subscribe, downloads.snapshot);
  const up = useSyncExternalStore(uploads.subscribe, uploads.snapshot);
  const label =
    up.length === 0 ? "Downloads" : down.length === 0 ? "Uploads" : "Downloads and uploads";
  return (
    <>
      <TakenNames />
      {down.length + up.length > 0 && (
        <section
          aria-label={label}
          className="fixed bottom-4 left-4 z-50 flex max-h-[50dvh] w-[min(22rem,calc(100vw-2rem))] flex-col gap-2 overflow-y-auto rounded-lg border border-l2 bg-card p-3 text-sm text-t1 shadow-lg max-sm:top-[calc(env(safe-area-inset-top)+3.75rem)] max-sm:bottom-auto"
        >
          {down.map((row) => (
            <DownloadLine key={`down-${row.id}`} row={row} />
          ))}
          {up.map((row) => (
            <UploadLine key={`up-${row.id}`} row={row} />
          ))}
        </section>
      )}
    </>
  );
}

function DownloadLine({ row }: { readonly row: DownloadRow }): ReactNode {
  return (
    <TransferLine
      name={row.name}
      doing="Downloading"
      size={row.size}
      moved={row.got}
      ended={row.state === "running" ? null : endText(row)}
      failed={row.state === "failed"}
      onCancel={() => downloads.cancel(row.id)}
      onDismiss={() => downloads.dismiss(row.id)}
      {...(row.state === "saved"
        ? { action: { label: "Show in folder", run: () => downloads.show(row.id) } }
        : {})}
    />
  );
}

function UploadLine({ row }: { readonly row: UploadRow }): ReactNode {
  const under = row.state === "waiting" || row.state === "running";
  const place = row.directory === "" ? "the folder" : row.directory;
  return (
    <TransferLine
      name={row.name}
      doing="Uploading"
      size={row.state === "waiting" ? 0 : row.size}
      moved={row.sent}
      ended={
        under
          ? null
          : row.state === "saved"
            ? `Uploaded to ${place}`
            : row.state === "cancelled"
              ? "Canceled"
              : `Could not upload. ${asSentence(row.detail ?? "")}`
      }
      failed={row.state === "failed"}
      onCancel={() => uploads.cancel(row.id)}
      onDismiss={() => uploads.dismiss(row.id)}
      {...(row.again === null
        ? {}
        : {
            action: {
              label: row.again === "replace" ? "Replace" : "Try again",
              run: () => uploads.again(row.id),
            },
          })}
    />
  );
}

function TransferLine({
  name,
  doing,
  size,
  moved,
  ended,
  failed,
  action,
  onCancel,
  onDismiss,
}: {
  readonly name: string;
  readonly doing: "Downloading" | "Uploading";
  /** 0 while it has not started. */
  readonly size: number;
  readonly moved: number;
  /** How it ended; null while it runs. */
  readonly ended: string | null;
  readonly failed: boolean;
  readonly action?: { readonly label: string; readonly run: () => void };
  readonly onCancel: () => void;
  readonly onDismiss: () => void;
}): ReactNode {
  const percent = size === 0 ? null : Math.round((100 * moved) / size);
  return (
    <div role={failed ? "alert" : "status"} className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium" title={name}>
          {name}
        </span>
        {ended === null && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {action !== undefined && (
          <Button size="sm" variant="ghost" onClick={action.run}>
            {action.label}
          </Button>
        )}
        {ended !== null && (
          <Button size="sm" variant="ghost" aria-label={`Dismiss ${name}`} onClick={onDismiss}>
            ✕
          </Button>
        )}
      </div>
      {ended === null && (
        <>
          <div
            role="progressbar"
            aria-label={`${doing} ${name}`}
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
            {size === 0
              ? doing === "Downloading"
                ? "Starting…"
                : "Waiting…"
              : `${sizeText(moved)} of ${sizeText(size)} (${percent} %)`}
          </p>
        </>
      )}
      {ended !== null && <p className="text-xs text-t3">{ended}</p>}
    </div>
  );
}

function endText(row: DownloadRow): string {
  switch (row.state) {
    case "saved":
      return `Saved to ${row.detail ?? "your Downloads folder"}`;
    case "browser":
      return `${sizeText(row.size)}. Shown in your browser's downloads`;
    case "cancelled":
      return "Canceled";
    case "failed":
      return `Could not download. ${asSentence(row.detail ?? "Try again.")}`;
    default:
      return "";
  }
}
