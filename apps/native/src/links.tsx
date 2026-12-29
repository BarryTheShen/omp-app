/**
 * What a tapped link does, as in the omp app (`apps/ui/src/links/LinkEngine.tsx`): a link to a file of the chat's folder
 * (a path such as `reports/report.md`, or `file://`) opens the file in the app, read over its connection; a file outside
 * the folder, or text that belongs to no chat's folder, says so; a web page, a mail and a SiYuan block open outside the
 * app, and no other address does.
 */
import type { AppClient } from "@omp-app/client";
import {
  chatOfAddress,
  type FolderPath,
  type ThreadId,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import { filesOf, resolveFileLink } from "../../ui/src/links/fileLinks";
import { openedFiles } from "../../ui/src/panels/files/openedFiles";
import {
  isFileHref,
  linkedFiles,
} from "../../ui/src/vendor/collab-web/components/transcript/fileHref";
import { useLatest } from "./latest";
import { cannotOpen, openOutside } from "./outside";

type Follow = (href: string) => void;

const LinkContext = createContext<Follow>((href) => {
  if (isFileHref(href))
    cannotOpen(`${href.trim()} names a file, but this text belongs to no chat's folder.`);
  else openOutside(href);
});

/** Follows a tapped link from where the text is. */
export const useFollowLink = (): Follow => useContext(LinkContext);

/** A file of the chat's folder that a text names, and the connection it is read over. */
export interface NamedFile {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
}
const FilesContext = createContext<(href: string) => NamedFile | null>(() => null);

/** The file an address in the text names; null for one outside the chat's folder, or text that belongs to none. */
export const useNamedFile = (href: string): NamedFile | null => {
  const named = useContext(FilesContext);
  return useMemo(() => named(href), [named, href]);
};

const AheadContext = createContext<((hrefs: readonly string[]) => () => void) | null>(null);

/** Loads the small files that `markdown`, on the screen, links to, so that one is here before it is tapped. */
export function useLinkedFiles(markdown: string): void {
  const ahead = useContext(AheadContext);
  useEffect(() => {
    const files = ahead === null ? [] : linkedFiles(markdown);
    if (files.length > 0) return ahead?.(files);
  }, [ahead, markdown]);
}

/**
 * Text inside this belongs to `folder` (null: to none); `from` is the folder (relative to it) its relative links start
 * from, as a Markdown file's own.
 */
export function LinkPlace({
  client,
  folder,
  from = "",
  onOpenFile,
  children,
}: {
  client: AppClient;
  folder: FolderPath | null;
  from?: string;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  children: ReactNode;
}) {
  const around = useFollowLink();
  const openFile = useLatest(onOpenFile);
  const follow = useMemo<Follow>(
    () => (href) => {
      if (!isFileHref(href)) {
        around(href);
        return;
      }
      if (folder === null) {
        cannotOpen(`${href.trim()} names a file, but this text belongs to no chat's folder.`);
        return;
      }
      const link = resolveFileLink(href, folder, from);
      if (link.kind === "outside") {
        cannotOpen(`${link.path} is outside this chat's folder: links open only its own files.`);
        return;
      }
      openFile(folder, link.path);
    },
    [around, folder, from, openFile],
  );
  const ahead = useMemo(
    () =>
      folder === null
        ? null
        : (hrefs: readonly string[]) =>
            openedFiles(client).ahead(folder, filesOf(hrefs, folder, from)),
    [client, folder, from],
  );
  const named = useMemo(
    () =>
      (href: string): NamedFile | null => {
        if (folder === null) return null;
        const link = resolveFileLink(href, folder, from);
        return link.kind === "outside" ? null : { client, folder, path: link.path };
      },
    [client, folder, from],
  );
  return (
    <LinkContext.Provider value={follow}>
      <FilesContext.Provider value={named}>
        <AheadContext.Provider value={ahead}>{children}</AheadContext.Provider>
      </FilesContext.Provider>
    </LinkContext.Provider>
  );
}

/** Inside this, which is the whole app, the link of a chat that any text names opens the chat. */
export function ChatLinks({
  onOpenChat,
  children,
}: {
  onOpenChat: (chat: ThreadId) => void;
  children: ReactNode;
}) {
  const around = useFollowLink();
  const openChat = useLatest(onOpenChat);
  const follow = useMemo<Follow>(
    () => (href) => {
      const chat = chatOfAddress(href.trim());
      if (chat === null) around(href);
      else openChat(chat);
    },
    [around, openChat],
  );
  return <LinkContext.Provider value={follow}>{children}</LinkContext.Provider>;
}

/** A Workbench thread's link (`omp-thread:<id>`), as the daily briefing writes its titles. */
const THREAD_LINK = /^omp-thread:([A-Za-z0-9_-]{1,64})$/;

/**
 * Inside this, a thread's link opens the thread (`onOpenThread`), and that of a chat a message (`chatsAsLinks`) or a
 * notice names the chat in `onOpenChat`'s way, where there is one; any other link is followed as around it.
 */
export function ThreadLinks({
  onOpenThread,
  onOpenChat,
  children,
}: {
  onOpenThread: (id: string) => void;
  onOpenChat?: (chat: ThreadId) => void;
  children: ReactNode;
}) {
  const around = useFollowLink();
  const openThread = useLatest(onOpenThread);
  const openChat = useLatest(onOpenChat ?? (() => undefined));
  const opensChats = onOpenChat !== undefined;
  const follow = useMemo<Follow>(
    () => (href) => {
      const thread = THREAD_LINK.exec(href.trim());
      const chat = opensChats ? chatOfAddress(href.trim()) : null;
      if (thread?.[1] !== undefined) openThread(thread[1]);
      else if (chat !== null) openChat(chat);
      else around(href);
    },
    [around, openThread, openChat, opensChats],
  );
  return <LinkContext.Provider value={follow}>{children}</LinkContext.Provider>;
}
