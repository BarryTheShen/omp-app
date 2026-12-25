import type { AppClient } from "@omp-app/client";
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { FileDialog } from "../panels/files/FileDialog";
import { openedFiles } from "../panels/files/openedFiles";
import {
  FileLinkContext,
  FilesAheadContext,
} from "../vendor/collab-web/components/transcript/Markdown";
import { filesOf, resolveFileLink } from "./fileLinks";

/**
 * The app's one way of following links in rendered text (the chat's replies, Workbench, questions, plans, previews,
 * lite): the Markdown engine (`vendor/…/Markdown.tsx`) renders every text the same way, and what a click on a file link
 * does comes from here. A place of the app says only which folder its text belongs to (`LinkPlace`); how a file opens
 * comes from the nearest `FileOpenerScope` (over the chat's room in the full app; over the screen on a phone, in lite and
 * wherever no part opens it its own way); a link that cannot open says why, never nothing. Web links open in a new tab,
 * `#section` links scroll their own text (the Markdown engine itself).
 */
export interface FileOpener {
  /** The connection the files are read over. */
  readonly client: AppClient;
  /** Opens a file of a folder over the chat's room, or over the screen; `back` names where its Back returns. */
  readonly open: (folder: FolderPath, path: WorkspaceRelativePath, back: string) => void;
  /** Says why a link was not followed, for a moment. */
  readonly say: (text: string) => void;
  /** Loads the small ones of the files a text on the screen links to; returns what lets go of them. */
  readonly ahead: (folder: FolderPath, paths: readonly WorkspaceRelativePath[]) => () => void;
}

const OpenerContext = createContext<FileOpener | null>(null);

/** A file of the chat's folder that a text names, and the connection it is read over. */
export interface NamedFile {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
}

const NamedFileContext = createContext<(href: string) => NamedFile | null>(() => null);

/** The file a link here names, for a text that shows it (`TextPicture`); null for one outside the folder. */
export function useNamedFile(href: string): NamedFile | null {
  const named = use(NamedFileContext);
  return useMemo(() => named(href), [named, href]);
}

/** The place around: its folder and what a file opened from it calls going back to it. */
const PlaceContext = createContext<{ readonly folder: FolderPath | null; readonly back: string }>({
  folder: null,
  back: "Back",
});

/** What a click on a file link in this place does: its folder resolved, then opened or refused with words. */
function follower(
  opener: FileOpener | null,
  folder: FolderPath | null,
  from: string,
  back: string,
): (href: string) => void {
  return (href) => {
    if (opener === null) return;
    if (folder === null) {
      opener.say(`${href.trim()} names a file, but this text belongs to no chat's folder.`);
      return;
    }
    const link = resolveFileLink(href, folder, from);
    if (link.kind === "outside") {
      opener.say(`${link.path} is outside this chat's folder: links open only its own files.`);
      return;
    }
    opener.open(folder, link.path, back);
  };
}

/**
 * The root of the engine, once for the app (and once in lite): files open over the screen in the app's file dialog
 * unless a part opens them its own way, and a link that cannot open says so at the foot of the window.
 */
export function LinkEngine({
  client,
  over,
  children,
}: {
  readonly client: AppClient;
  /** Hears how a file open over the screen is closed, while it is (`PlaceStore.over`: a step back closes it). */
  readonly over?: (close: () => void) => () => void;
  readonly children: ReactNode;
}): ReactNode {
  const [viewing, setViewing] = useState<{
    readonly folder: FolderPath;
    readonly path: WorkspaceRelativePath;
    readonly back: string;
  } | null>(null);
  useEffect(() => (viewing === null ? undefined : over?.(() => setViewing(null))), [viewing, over]);
  const [notice, setNotice] = useState<{ readonly text: string; readonly at: number } | null>(null);
  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const opener = useMemo<FileOpener>(
    () => ({
      client,
      open: (folder, path, back) => setViewing({ folder, path, back }),
      say: (text) => setNotice({ text, at: Date.now() }),
      ahead: (folder, paths) => openedFiles(client).ahead(folder, paths),
    }),
    [client],
  );
  return (
    <OpenerContext value={opener}>
      <LinkPlace folder={null}>{children}</LinkPlace>
      {viewing !== null && (
        <FileDialog
          client={client}
          folder={viewing.folder}
          path={viewing.path}
          back={viewing.back}
          onClose={() => setViewing(null)}
        />
      )}
      {notice !== null && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 z-50 max-w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 rounded-lg border border-l2 bg-card px-3 py-2 text-sm text-t1 shadow-lg"
        >
          {notice.text}
        </div>
      )}
    </OpenerContext>
  );
}

/**
 * A part of the app that opens files its own way (over the chat's room); `open` null keeps the way of the part around it.
 * Refusals are said as around it.
 */
export function FileOpenerScope({
  open,
  children,
}: {
  readonly open: ((folder: FolderPath, path: WorkspaceRelativePath) => void) | null;
  readonly children: ReactNode;
}): ReactNode {
  const around = use(OpenerContext);
  const opener = useMemo<FileOpener | null>(
    () => (around === null || open === null ? around : { ...around, open }),
    [around, open],
  );
  return <OpenerContext value={opener}>{children}</OpenerContext>;
}

/**
 * The folder the text inside belongs to (a chat's, a thread's chat's), and where its relative links start (`from`: a
 * Markdown file's own folder; the folder itself by default). Null: no folder, so a file link says it cannot open.
 * `back`: what a file opened over the screen from here calls going back (its Back button: "Chat"); the place around's
 * when not given.
 */
export function LinkPlace({
  folder,
  from = "",
  back,
  children,
}: {
  readonly folder: FolderPath | null;
  readonly from?: string;
  readonly back?: string;
  readonly children: ReactNode;
}): ReactNode {
  const opener = use(OpenerContext);
  const around = use(PlaceContext);
  const backTo = back ?? around.back;
  const place = useMemo(() => ({ folder, back: backTo }), [folder, backTo]);
  const follow = useMemo(
    () => follower(opener, folder, from, backTo),
    [opener, folder, from, backTo],
  );
  const ahead = useMemo(
    () =>
      opener === null || folder === null
        ? null
        : (hrefs: readonly string[]) => opener.ahead(folder, filesOf(hrefs, folder, from)),
    [opener, folder, from],
  );
  const named = useCallback(
    (href: string): NamedFile | null => {
      const link = folder === null ? null : resolveFileLink(href, folder, from);
      if (opener === null || folder === null || link?.kind !== "file") return null;
      return { client: opener.client, folder, path: link.path };
    },
    [opener, folder, from],
  );
  return (
    <PlaceContext value={place}>
      <FileLinkContext value={follow}>
        <NamedFileContext value={named}>
          <FilesAheadContext value={ahead}>{children}</FilesAheadContext>
        </NamedFileContext>
      </FileLinkContext>
    </PlaceContext>
  );
}

/** What the engine does with a file link here, for a place that follows a link outside rendered text. */
export function useFileLink(): (href: string) => void {
  const follow = use(FileLinkContext);
  return useCallback((href: string) => follow?.(href), [follow]);
}
