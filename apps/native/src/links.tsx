/**
 * What a tapped link does, as in the omp app (`apps/ui/src/links/LinkEngine.tsx`): a link to a file of the chat's folder
 * (a path such as `reports/report.md`, or `file://`) opens the file in the app, read over its connection; a file outside
 * the folder, or text that belongs to no chat's folder, says so; any other link opens outside the app (Safari, Mail).
 */
import type { FolderPath, WorkspaceRelativePath } from "@omp-app/contracts";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { Alert, Linking } from "react-native";
import { resolveFileLink } from "../../ui/src/links/fileLinks";
import { isFileHref } from "../../ui/src/vendor/collab-web/components/transcript/fileHref";

type Follow = (href: string) => void;

const outward = (href: string): void => {
  void Linking.openURL(href).catch(() => undefined);
};

const say = (words: string): void => Alert.alert("Can't open that link", words);

const LinkContext = createContext<Follow>((href) => {
  if (isFileHref(href))
    say(`${href.trim()} names a file, but this text belongs to no chat's folder.`);
  else outward(href);
});

/** Follows a tapped link from where the text is. */
export const useFollowLink = (): Follow => useContext(LinkContext);

/**
 * Text inside this belongs to `folder` (null: to none); `from` is the folder (relative to it) its relative links start
 * from, as a Markdown file's own.
 */
export function LinkPlace({
  folder,
  from = "",
  onOpenFile,
  children,
}: {
  folder: FolderPath | null;
  from?: string;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  children: ReactNode;
}) {
  const follow = useMemo<Follow>(
    () => (href) => {
      if (!isFileHref(href)) {
        outward(href);
        return;
      }
      if (folder === null) {
        say(`${href.trim()} names a file, but this text belongs to no chat's folder.`);
        return;
      }
      const link = resolveFileLink(href, folder, from);
      if (link.kind === "outside") {
        say(`${link.path} is outside this chat's folder: links open only its own files.`);
        return;
      }
      onOpenFile(folder, link.path);
    },
    [folder, from, onOpenFile],
  );
  return <LinkContext.Provider value={follow}>{children}</LinkContext.Provider>;
}

/** A Workbench thread's link (`omp-thread:<id>`), as the daily briefing writes its titles. */
const THREAD_LINK = /^omp-thread:([A-Za-z0-9_-]{1,64})$/;

/** Inside this, a thread's link opens the thread (`onOpenThread`); any other link is followed as around it. */
export function ThreadLinks({
  onOpenThread,
  children,
}: {
  onOpenThread: (id: string) => void;
  children: ReactNode;
}) {
  const around = useFollowLink();
  const follow = useMemo<Follow>(
    () => (href) => {
      const thread = THREAD_LINK.exec(href.trim());
      if (thread?.[1] !== undefined) onOpenThread(thread[1]);
      else around(href);
    },
    [around, onOpenThread],
  );
  return <LinkContext.Provider value={follow}>{children}</LinkContext.Provider>;
}
