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
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo } from "react";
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
    cannotOpen(`Could not open ${href.trim()}. This text is not linked to a chat folder.`);
  else openOutside(href);
});

/** A Workbench thread's link (`omp-thread:<id>`), as the daily briefing writes its titles. */
const THREAD_LINK = /^omp-thread:([A-Za-z0-9_-]{1,64})$/;

/** What opens the threads and the chats a text names (`ThreadLinks`), wherever its other links lead. */
interface Openers {
  readonly thread: (id: string) => void;
  readonly chat: (chat: ThreadId) => void;
}
const OpenersContext = createContext<Openers | null>(null);

/** Follows a tapped link from where the text is. */
export function useFollowLink(): Follow {
  const follow = useContext(LinkContext);
  const openers = useContext(OpenersContext);
  return useCallback(
    (href) => {
      const thread = THREAD_LINK.exec(href.trim())?.[1];
      const chat = chatOfAddress(href.trim());
      if (openers !== null && thread !== undefined) openers.thread(thread);
      else if (openers !== null && chat !== null) openers.chat(chat);
      else follow(href);
    },
    [follow, openers],
  );
}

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
  const openFile = useLatest(onOpenFile);
  const follow = useMemo<Follow>(
    () => (href) => {
      if (!isFileHref(href)) {
        openOutside(href);
        return;
      }
      if (folder === null) {
        cannotOpen(`Could not open ${href.trim()}. This text is not linked to a chat folder.`);
        return;
      }
      const link = resolveFileLink(href, folder, from);
      if (link.kind === "outside") {
        cannotOpen(
          `${link.path} is outside this chat's folder. Links open only files in this folder.`,
        );
        return;
      }
      openFile(folder, link.path);
    },
    [folder, from, openFile],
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

/**
 * Inside this, a link to a thread opens it (`onOpenThread`), and that of a chat a message (`chatsAsLinks`) or a notice
 * names the chat (`onOpenChat`; left out: as around it); any other link is followed from its place (`LinkPlace`).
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
  const around = useContext(OpenersContext);
  const openThread = useLatest(onOpenThread);
  const openChat = useLatest((chat: ThreadId) => (onOpenChat ?? around?.chat)?.(chat));
  const openers = useMemo<Openers>(
    () => ({ thread: openThread, chat: openChat }),
    [openThread, openChat],
  );
  return <OpenersContext.Provider value={openers}>{children}</OpenersContext.Provider>;
}
