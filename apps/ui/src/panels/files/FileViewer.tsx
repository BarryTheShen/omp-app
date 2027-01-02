import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  asSentence,
  type FileHash,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
  type WorkspaceStatResult,
} from "@omp-app/contracts";
import { Download, ExternalLink, Maximize2, X } from "lucide-react";
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Boundary } from "../../Boundary";
import { begun, moment } from "../../clock";
import { downloads } from "../../downloads/store";
import { lastSeenOf } from "../../lastSeen";
import { LinkPlace } from "../../links/LinkEngine";
import { pictureFile } from "../../links/textPictures";
import { loadable } from "../../loadable";
import { useWaitProbe } from "../../perf/waits";
import type { FileOver } from "../../place/places";
import { offerUndo } from "../../undoOffer";
import { Markdown } from "../../vendor/collab-web/components/transcript/Markdown";
import { ArchiveView } from "./ArchiveView";
import { HtmlPreview } from "./HtmlPreview";
import { drawable } from "./heic";
import { laidOut } from "./json";
import { NotebookView } from "./NotebookView";
import { NotShown } from "./NotShown";
import { baseName } from "./names";
import { bytesOf, openedFiles } from "./openedFiles";
import { PagesView, PdfView } from "./PagesView";
import type { PdfSource } from "./PdfView";
import { type OnDisk, onDisk, saveCopy, saveText } from "./save";
import { TableView } from "./TableView";
import { readFileBytes, readFileRange, sizeText, toBase64 } from "./transfer";
import { forgetEdits, keepEdits, keepText, keptEdits, unsavedKey } from "./unsaved";
import {
  choosePanelViewer,
  decodeTable,
  decodeText,
  isJson,
  isSheets,
  isTabbed,
  type PanelChoice,
  TEXT_EDIT_BYTES,
} from "./viewer";

/**
 * CodeMirror loads only when the Files panel shows or a text viewer opens (#2782: the main script stays small); the panel
 * preloads it, so that the first file opens in it at once (`loadable`).
 */
export const codeEditor = loadable("code-editor", () =>
  import("./CodeEditor").then((module) => module.default),
);
const CodeEditor = codeEditor.Component;
/** The merge view loads only when a save meets a changed file. */
const { Component: MergeCompare } = loadable("merge", () =>
  import("./MergeCompare").then((module) => module.default),
);

/** Whether a table was last shown as its source, for each of the files shown last. */
const keptAsSource = lastSeenOf<boolean>("files.table-source", 50, (stored) =>
  typeof stored === "boolean" ? stored : undefined,
);

/** The kinds of text with another view beside their source, by that view's name. */
const OTHER_VIEWS: Partial<Record<PanelChoice["kind"], string>> = {
  markdown: "Rendered",
  html: "Rendered",
  table: "Table",
  notebook: "Notebook",
  json: "Tree",
};

/** A change on disk to the open file, told by the Files panel; `at` tells the same change twice apart. */
export interface DiskChange {
  readonly change: "created" | "modified" | "deleted";
  readonly at: number;
}

type Shown =
  | { readonly state: "loading" }
  | { readonly state: "failed"; readonly message: string }
  | {
      readonly state: "ready";
      readonly stat: WorkspaceStatResult;
      readonly choice: PanelChoice;
      readonly bytes: Uint8Array;
      /** The picture as the browser draws it, where that is not the file itself. */
      readonly picture?: Blob;
      /** Every byte of the file is read (not only its first part). */
      readonly complete: boolean;
    };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface FileViewerProps extends FileOver {
  readonly client: AppClient;
  readonly change: DiskChange | null;
  readonly onClose: () => void;
  /** Shows it over the chat's room instead, for wide reading and editing. */
  readonly onOpenWide?: () => void;
  /** Hears whether the open file has edits not saved. */
  readonly onDirtyChange?: (dirty: boolean) => void;
  /** A copy was saved beside the file (Save as copy). */
  readonly onCopySaved?: (copy: WorkspaceRelativePath) => void;
  /** For an HTML file: sharing it as a page, and opening it in the browser (#2788). */
  readonly pageShare?: ReactNode;
}

/**
 * The Files panel's viewer (#2782): a file shown by its type, text edited and saved against the hash it was opened
 * with. A save over a file changed on disk shows both texts beside each other instead; a change on disk reloads an unedited file in place and puts a banner over an
 * edited one; unsaved edits are kept and come back.
 */
export function FileViewer({
  client,
  folder,
  path,
  readOnly = false,
  change,
  onClose,
  onOpenWide,
  onDirtyChange,
  onCopySaved,
  pageShare,
}: FileViewerProps): ReactNode {
  const name = baseName(path);
  const keptKey = unsavedKey(folder, path);
  const files = useMemo(() => client.port(WorkspaceFilesPort), [client]);
  const asSource = useMemo(() => keptAsSource(keptKey), [keptKey]);
  const [shown, setShown] = useState<Shown>({ state: "loading" });
  useWaitProbe(client, "files: a file", shown.state === "loading", "files");
  /** The text in the editor, and the text and hash on disk it was opened from or last saved as. */
  const [mine, setMine] = useState("");
  const [baseText, setBaseText] = useState("");
  const [baseHash, setBaseHash] = useState<FileHash | null>(null);
  const [editing, setEditing] = useState(false);
  const [rendered, setRendered] = useState(true);
  const [wrap, setWrap] = useState(true);
  const [fit, setFit] = useState(true);
  const [banner, setBanner] = useState<"changed" | "deleted" | "restored" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  /** Both texts of a file that changed since it was opened, side by side. */
  const [conflict, setConflict] = useState<(OnDisk & { readonly mine: string }) | null>(null);
  /** Why the last step of settling it did nothing. */
  const [unsettled, setUnsettled] = useState<string | null>(null);
  const [merged, setMerged] = useState("");
  const [confirmRecreate, setConfirmRecreate] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Why PDF.js could not draw this PDF; the viewer offers Open and Download instead. */
  const [pdfFailure, setPdfFailure] = useState<string | null>(null);
  const dirty = shown.state === "ready" && mine !== baseText;
  const known = shown.state === "ready" && shown.complete && shown.choice.editable;
  /** A long text loaded whole: a change of its file does not take the reader back to the start of it. */
  const isAllOfLong = shown.state === "ready" && shown.choice.partial && shown.complete;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const keep = useRef({ known, dirty, mine, baseHash, isAllOfLong });
  keep.current = { known, dirty, mine, baseHash, isAllOfLong };

  /** Shows the file: `first`, as this connection last had it, until its folder says whether it still is that. */
  const load = useCallback(
    async (all = false, first = false) => {
      const opened = openedFiles(client);
      const show = async (stat: WorkspaceStatResult, whole: Uint8Array | null): Promise<void> => {
        let choice = choosePanelViewer(path, stat, {
          pages: client.hasCapability("host.file-pages"),
          archives: client.hasCapability("host.file-archives"),
        });
        if (readOnly) choice = { ...choice, editable: false };
        // A longer PDF is read as PDF.js asks for its parts (`pdfSource`), not whole first: a large one showed nothing
        // until every byte had come over the link.
        const byParts = choice.kind === "pdf" && whole === null;
        if (["other", "pages", "archive"].includes(choice.kind) || byParts) {
          setShown({ state: "ready", stat, choice, bytes: new Uint8Array(), complete: false });
          return;
        }
        const read =
          whole !== null
            ? { bytes: whole, size: whole.length }
            : await readFileBytes(
                files,
                folder,
                path,
                choice.partial && !all ? TEXT_EDIT_BYTES : undefined,
              );
        const complete = read.bytes.length >= read.size;
        if (["text", "markdown", "html", "table", "notebook"].includes(choice.kind)) {
          const { text, foreign } =
            choice.kind === "table"
              ? decodeTable(read.bytes, !complete)
              : { text: decodeText(read.bytes, !complete), foreign: null };
          if (text === null) {
            choice = { kind: "other", editable: false, partial: false, sniff: false };
          } else {
            if (choice.kind === "text" && complete && isJson(path) && laidOut(text) !== null)
              choice = { ...choice, kind: "json" };
            if (foreign !== null) {
              choice = { ...choice, editable: false };
              setStatus(
                `This file is encoded in ${foreign}, not UTF-8. It can be viewed here but not edited.`,
              );
            }
            const kept = await keptEdits(keptKey);
            const restore = kept !== undefined && kept.text !== text && choice.editable && complete;
            // Saved from elsewhere: as unsaved edits they would come back once the file changes.
            if (kept?.text === text) void forgetEdits(keptKey);
            setBaseText(text);
            setBaseHash(restore ? kept.hash : stat.hash);
            setMine(restore ? kept.text : text);
            setBanner(restore ? "restored" : null);
            if (restore) setEditing(true);
          }
        }
        let picture: Blob | undefined;
        if (choice.kind === "image")
          try {
            picture = await drawable(new Blob([read.bytes as BlobPart], { type: stat.mediaType }));
          } catch (error) {
            choice = { kind: "other", editable: false, partial: false, sniff: false };
            setStatus(`Could not display this image. ${asSentence(errorText(error))}`);
          }
        setShown({ state: "ready", stat, choice, bytes: read.bytes, picture, complete });
      };
      const kept = first ? opened.kept(folder, path) : null;
      // A picture the text shows is here too, however long its file.
      const before =
        kept === null
          ? first
            ? await pictureFile(folder, path)
            : null
          : { stat: kept.stat, whole: bytesOf(kept) };
      try {
        if (before !== null) {
          await show(before.stat, before.whole);
          if (await opened.current(folder, path, before)) return;
        }
        // It shows as it is now, unless something was typed meanwhile: that is told as a change is.
        const file = await opened.openOver(() => keep.current.dirty, folder, path);
        if (file === null) {
          setBanner("changed");
          return;
        }
        await show(file.stat, bytesOf(file));
      } catch (error) {
        // A link to a file that is not there (a path from the wrong folder) names both, not the server's "docs is not
        // there" for the first missing folder on the way.
        const missing = error instanceof AppFailure && error.appError.code === "not_found";
        // What is shown stays: the line went before its folder could say whether it still is that, or it is gone from there.
        if (before !== null) {
          if (missing) setBanner("deleted");
          else setStatus("Showing the last loaded version. Could not check for changes.");
          return;
        }
        setShown({
          state: "failed",
          message: !missing
            ? errorText(error)
            : readOnly
              ? `${name} is no longer in the chat's folder.`
              : `${path} is not in ${folder}.`,
        });
      }
    },
    [client, files, folder, path, name, readOnly, keptKey],
  );

  useEffect(() => {
    setShown({ state: "loading" });
    keep.current = { ...keep.current, known: false, dirty: false };
    setEditing(false);
    setBanner(null);
    setStatus(null);
    setRendered(asSource.get() !== true);
    void load(false, true);
  }, [load, asSource]);

  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  // Unsaved edits are kept every 2 seconds and as the file goes, and forgotten once saved or dropped.
  useEffect(() => keepEdits(keptKey, () => keep.current), [keptKey]);

  // A change on disk: an unedited file reloads in place; an edited one gets a banner. A disk holding what this viewer
  // last read or saved is no change: a save's own write is told too, and must not read as someone else's.
  // biome-ignore lint/correctness/useExhaustiveDependencies: heard once per change told
  useEffect(() => {
    if (change === null) return;
    if (change.change === "deleted") {
      setBanner("deleted");
      return;
    }
    let live = true;
    void files
      .stat({ folder, path })
      .then((stat) => {
        if (!live) return;
        if (stat.hash !== null && stat.hash === keep.current.baseHash) {
          setBanner((now) => (now === "deleted" ? null : now));
          return;
        }
        if (keep.current.dirty || keep.current.isAllOfLong) {
          setBanner("changed");
          return;
        }
        void load().then(() => {
          if (!keep.current.dirty) setStatus("Updated");
        });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [change]);

  const url = useMemo(() => {
    if (shown.state !== "ready" || shown.bytes.length === 0) return null;
    if (!["image", "pdf", "audio", "video"].includes(shown.choice.kind)) return null;
    // An SVG can hold a program. By an address of the app's own it would run as the app once opened by itself ("Open
    // Image in New Tab"); as `data:` it runs nowhere.
    if (shown.stat.mediaType === "image/svg+xml")
      return `data:image/svg+xml;base64,${toBase64(shown.bytes)}`;
    return URL.createObjectURL(
      shown.picture ?? new Blob([shown.bytes as BlobPart], { type: shown.stat.mediaType }),
    );
  }, [shown]);
  useEffect(
    () => () => {
      if (url !== null) URL.revokeObjectURL(url);
    },
    [url],
  );

  const pdfSource = useMemo((): PdfSource | null => {
    if (shown.state !== "ready" || shown.choice.kind !== "pdf") return null;
    const { bytes, complete, stat } = shown;
    const version = { size: stat.size, modifiedMs: stat.modifiedMs };
    return {
      size: stat.size,
      read: async (begin, end) =>
        complete
          ? bytes.slice(begin, end)
          : readFileRange(files, folder, path, begin, end, version),
    };
  }, [shown, files, folder, path]);

  // A PDF that PDF.js could not draw is read whole, for Open; Download reads it whole by itself.
  useEffect(() => {
    if (pdfFailure === null || shown.state !== "ready" || shown.choice.kind !== "pdf") return;
    if (shown.complete) return;
    let live = true;
    void readFileBytes(files, folder, path)
      .then((read) => {
        if (live) setShown({ ...shown, bytes: read.bytes, complete: true });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pdfFailure, shown, files, folder, path]);

  const forget = () => void forgetEdits(keptKey);
  /** The file on disk holds `text` now. */
  const nowOnDisk = (text: string, hash: FileHash | null): void => {
    openedFiles(client).drop(folder, path);
    setBaseText(text);
    setBaseHash(hash);
    setShown((was) =>
      was.state === "ready" ? { ...was, bytes: new TextEncoder().encode(text) } : was,
    );
  };

  const save = async (recreate = false): Promise<void> => {
    if (busy) return;
    if (banner === "deleted" && !recreate) {
      setConfirmRecreate(true);
      return;
    }
    setBusy(true);
    try {
      const result = await saveText(
        files,
        folder,
        path,
        mine,
        banner === "deleted" ? null : baseHash,
      );
      if (result.kind === "conflict") {
        // With what was typed since the press.
        await compare(keep.current.mine);
        return;
      }
      nowOnDisk(mine, result.hash);
      setBanner(null);
      setStatus("Saved");
      forget();
    } catch (error) {
      setStatus(`Could not save the file. ${asSentence(errorText(error))}`);
    } finally {
      setBusy(false);
    }
  };

  /** One step of settling a changed file. What goes wrong is said in the file's line, and beside both texts, which stay. */
  const settle = async (step: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setUnsettled(null);
    try {
      await step();
    } catch (error) {
      const why = `Could not complete the action. ${asSentence(errorText(error))}`;
      setStatus(why);
      setUnsettled(why);
    } finally {
      setBusy(false);
    }
  };

  /** Shows the disk's text beside `text`. */
  const compare = async (text: string): Promise<void> => {
    const there = await onDisk(files, folder, path);
    setUnsettled(null);
    setMerged(text);
    setConflict({ ...there, mine: text });
  };

  const settled = (said: string | null): void => {
    setConflict(null);
    setBanner(null);
    setStatus(said);
    forget();
  };

  /** Puts `text` back as unsaved edits over what is on disk, in the editor or, once closed, for its next opening. */
  const bringBack = async (text: string, over: OnDisk): Promise<void> => {
    await keepText(keptKey, { text, hash: over.diskHash });
    if (!mounted.current) return;
    nowOnDisk(over.diskText, over.diskHash);
    setMine(text);
    setEditing(true);
    setStatus(null);
  };

  /** Saves the right side over the disk's text, which Undo writes back. */
  const keepMine = async (there: OnDisk): Promise<void> => {
    const result = await saveText(files, folder, path, merged, there.diskHash);
    if (result.kind === "conflict") {
      await compare(merged);
      return;
    }
    setMine(merged);
    nowOnDisk(merged, result.hash);
    settled("Saved");
    // A file deleted meanwhile had no text to put back.
    if (there.diskHash === null) return;
    offerUndo(`Saved over the version of ${name} on disk`, async () => {
      const back = await saveText(files, folder, path, there.diskText, result.hash);
      if (back.kind === "conflict") throw new Error("The file has changed again");
      await bringBack(merged, { diskText: there.diskText, diskHash: back.hash });
    });
  };

  /** The editor shows the disk's text. */
  const takeTheirs = (there: OnDisk, said: string | null): void => {
    setMine(there.diskText);
    nowOnDisk(there.diskText, there.diskHash);
    settled(said);
  };

  const copyMine = async (there: OnDisk): Promise<void> => {
    const copy = await saveCopy(files, folder, path, merged);
    takeTheirs(there, `Your version was saved as ${baseName(copy)}`);
    onCopySaved?.(copy);
  };

  /** Saves the file as it is shown, without what is typed and not saved; one shown in part comes from its folder. */
  const download = (): Promise<void> => {
    const whole =
      shown.state === "ready" && shown.complete && banner !== "changed" ? shown.bytes : null;
    return downloads.start(client, folder, path, whole);
  };

  const ready = shown.state === "ready" ? shown : null;
  const kind = ready?.choice.kind;
  const otherView = kind && OTHER_VIEWS[kind];
  const textual = kind === "text" || otherView !== undefined;
  const editable = ready?.choice.editable === true && ready.complete;
  const showsSource = kind === "text" || (textual && !rendered);
  // Edited, it may be no JSON for the moment: it shows as it is then.
  const lines = useMemo(() => (kind === "json" ? (laidOut(mine) ?? mine) : null), [kind, mine]);

  return (
    <section aria-label={`File ${name}`} className="flex h-full min-h-0 flex-col bg-panel">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b border-l2 px-2 py-1">
        {/* At least 8rem for the name: in a narrow panel the actions go to a row of their own instead. */}
        <span className="min-w-0 flex-[1_1_8rem] truncate text-sm text-t1" title={path}>
          {name}
          {dirty && <span className="text-t3"> · edited</span>}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {kind === "html" && pageShare}
          {otherView !== undefined && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                if (kind === "table") asSource.set(rendered);
                setRendered(!rendered);
              }}
            >
              {rendered ? "Source" : otherView}
            </Button>
          )}
          {showsSource && (
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={wrap}
              className="text-t3 hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1"
              onClick={() => setWrap((value) => !value)}
            >
              Wrap
            </Button>
          )}
          {kind === "image" && (
            <Button variant="ghost" size="sm" onClick={() => setFit((value) => !value)}>
              {fit ? "100%" : "Fit"}
            </Button>
          )}
          {/* In the Rendered view too: Edit opens the source to type in (#2794). */}
          {editable && textual && !editing && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setRendered(false);
                setEditing(true);
              }}
            >
              Edit
            </Button>
          )}
          {editable && (dirty || banner === "deleted") && (
            <Button size="sm" disabled={busy} onClick={() => void save()}>
              Save
            </Button>
          )}
          {ready !== null && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Download"
              onClick={() => void download()}
            >
              <Download />
            </Button>
          )}
          {onOpenWide !== undefined && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Open in a large window"
              title="Open in a large window"
              onClick={onOpenWide}
            >
              <Maximize2 />
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label="Close the file" onClick={onClose}>
            <X />
          </Button>
        </div>
      </header>
      {banner === "changed" && (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-2 bg-warn/10 px-2 py-1 text-xs text-t1"
        >
          <span className="flex-1">
            {isAllOfLong
              ? "Changed on disk since it was loaded."
              : "Changed on disk while you were editing."}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              void (isAllOfLong ? load(true) : settle(() => compare(keep.current.mine)))
            }
          >
            {isAllOfLong ? "Reload" : "Compare"}
          </Button>
        </div>
      )}
      {banner === "deleted" && (
        <div role="alert" className="shrink-0 bg-warn/10 px-2 py-1 text-xs text-t1">
          {editable ? "Deleted on disk. Saving restores the file." : "Deleted on disk."}
        </div>
      )}
      {banner === "restored" && (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 bg-l1 px-2 py-1 text-xs text-t1"
        >
          <span className="flex-1">Restored unsaved edits.</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setMine(baseText);
              setBanner(null);
              forget();
              offerUndo("Your edits were discarded", () =>
                bringBack(mine, { diskText: baseText, diskHash: baseHash }),
              );
            }}
          >
            Discard edits
          </Button>
        </div>
      )}
      {status !== null && (
        <p role="status" className="shrink-0 px-2 py-0.5 text-xs text-t3">
          {status}
        </p>
      )}
      <div className="relative min-h-0 flex-1 overflow-auto">
        {shown.state === "loading" && <p className="p-3 text-sm text-t3">Opening…</p>}
        {shown.state === "failed" && (
          <p role="alert" className="p-3 text-sm text-bad-ink">
            Could not open the file. {asSentence(shown.message)}
          </p>
        )}
        {ready !== null && showsSource && (
          <Boundary>
            <Suspense fallback={<p className="p-3 text-sm text-t3">Loading the editor…</p>}>
              <CodeEditor
                value={mine}
                path={path}
                readOnly={!(editable && editing)}
                wrap={wrap}
                onChange={setMine}
                onSave={() => void save()}
              />
            </Suspense>
          </Boundary>
        )}
        {lines !== null && rendered && (
          <Boundary>
            <Suspense fallback={<p className="p-3 text-sm text-t3">Loading the editor…</p>}>
              <CodeEditor
                value={lines}
                path={path}
                readOnly
                wrap
                onChange={() => undefined}
                onSave={() => void save()}
              />
            </Suspense>
          </Boundary>
        )}
        {ready !== null && (kind === "markdown" || kind === "notebook") && rendered && (
          // Its links start in its own folder, as on GitHub, and open within the folder it belongs to.
          <LinkPlace
            folder={folder}
            from={path.split("/").slice(0, -1).join("/")}
            readOnly={readOnly}
          >
            {kind === "notebook" ? (
              <NotebookView text={mine} name={name} />
            ) : (
              <section className="tr-root px-3 py-2" aria-label="Rendered">
                <Markdown text={mine} />
              </section>
            )}
          </LinkPlace>
        )}
        {ready !== null && kind === "html" && rendered && (
          <HtmlPreview html={mine} title={`${name}, rendered`} />
        )}
        {ready !== null && kind === "table" && rendered && (
          <TableView text={mine} tabs={isTabbed(path)} complete={ready.complete} name={name} />
        )}
        {ready !== null && kind === "image" && url !== null && (
          <div className="grid h-full place-items-center p-2">
            <img
              src={url}
              alt={name}
              className={fit ? "max-h-full max-w-full object-contain" : "max-w-none"}
            />
          </div>
        )}
        {ready !== null && kind === "pdf" && pdfSource !== null && pdfFailure === null && (
          <Boundary>
            <Suspense fallback={<p className="p-3 text-sm text-t3">Loading the PDF…</p>}>
              <PdfView source={pdfSource} name={name} onFailed={setPdfFailure} />
            </Suspense>
          </Boundary>
        )}
        {ready !== null && kind === "pdf" && pdfFailure !== null && (
          <NotShown
            why={`Could not display this PDF. ${asSentence(pdfFailure)}`}
            onDownload={() => void download()}
          >
            <Button
              variant="secondary"
              className="max-sm:h-11"
              disabled={url === null}
              onClick={() => url !== null && window.open(url, "_blank", "noopener")}
            >
              <ExternalLink /> Open
            </Button>
          </NotShown>
        )}
        {ready !== null && kind === "pages" && (
          <PagesView
            // A changed file has other pages.
            key={ready.stat.hash ?? ready.stat.modifiedMs}
            client={client}
            folder={folder}
            path={path}
            name={name}
            sheets={isSheets(path)}
            onDownload={() => void download()}
          />
        )}
        {ready !== null && kind === "archive" && (
          <ArchiveView
            key={ready.stat.hash ?? ready.stat.modifiedMs}
            client={client}
            folder={folder}
            path={path}
            name={name}
            onDownload={() => void download()}
          />
        )}
        {ready !== null && kind === "audio" && url !== null && (
          // biome-ignore lint/a11y/useMediaCaption: a file from the folder; it has no captions to give
          <audio controls src={url} className="m-3 w-[calc(100%-1.5rem)]" />
        )}
        {ready !== null && kind === "video" && url !== null && (
          // biome-ignore lint/a11y/useMediaCaption: a file from the folder; it has no captions to give
          <video controls src={url} className="max-h-full max-w-full" />
        )}
        {ready !== null && kind === "other" && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 p-3 text-sm">
            <dt className="text-t3">Name</dt>
            <dd className="truncate text-t1">{name}</dd>
            <dt className="text-t3">Size</dt>
            <dd className="text-t1">{sizeText(ready.stat.size)}</dd>
            <dt className="text-t3">Modified</dt>
            <dd className="text-t1">{begun(moment(ready.stat.modifiedMs))}</dd>
          </dl>
        )}
      </div>
      {ready !== null && !ready.complete && (kind === "text" || kind === "table") && (
        <div className="flex shrink-0 items-center gap-2 border-t border-l2 bg-panel px-2 py-1 text-xs text-t3">
          <span className="flex-1">
            Showing the first 2 MB of {sizeText(ready.stat.size)}, read-only.
          </span>
          <Button variant="ghost" size="sm" onClick={() => void load(true)}>
            Load all
          </Button>
        </div>
      )}
      <Dialog open={conflict !== null} onOpenChange={(open) => !open && setConflict(null)}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>This file changed since you opened it</DialogTitle>
            <DialogDescription>
              An agent or another program changed {name}. Your version is on the right, where you
              can edit it before you save.
            </DialogDescription>
          </DialogHeader>
          {conflict !== null && (
            <Boundary>
              <Suspense fallback={<p className="text-sm text-t3">Loading the comparison…</p>}>
                <MergeCompare
                  key={conflict.diskHash}
                  disk={conflict.diskText}
                  mine={conflict.mine}
                  path={path}
                  onChange={setMerged}
                />
              </Suspense>
            </Boundary>
          )}
          {unsettled !== null && (
            <p role="alert" className="text-sm text-bad-ink">
              {unsettled}
            </p>
          )}
          {conflict !== null && (
            <DialogFooter className="flex-wrap gap-2">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  takeTheirs(conflict, null);
                  offerUndo("Your edits were discarded", () => bringBack(merged, conflict));
                }}
              >
                Take theirs
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => void settle(() => copyMine(conflict))}
              >
                Save mine as copy
              </Button>
              <Button disabled={busy} onClick={() => void settle(() => keepMine(conflict))}>
                {merged === conflict.mine ? "Keep mine" : "Save merged"}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={confirmRecreate} onOpenChange={setConfirmRecreate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Restore the file?</DialogTitle>
            <DialogDescription>
              {name} was deleted on disk. Saving creates the file again with your text.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmRecreate(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setConfirmRecreate(false);
                void save(true);
              }}
            >
              Restore file
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
