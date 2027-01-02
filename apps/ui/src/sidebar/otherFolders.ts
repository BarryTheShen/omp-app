/** The chats of other folders a search in the chat list finds by their names, on the web and on the phone: no DOM. */
import type { AppClient } from "@omp-app/client";
import { type FolderPath, type FoundByName, SessionFileStore } from "@omp-app/contracts";
import { useEffect, useState } from "react";

/** How long typing pauses before the server is asked; the list's own titles show at once. */
const PAUSE_MS = 150;
const MOST = 30;

/** Said in the list when the server could not answer: the chats found for the words before would look found for these. */
export const SEARCH_FAILED = "Could not search other folders.";

/** A chat of another folder, with what its row shows and what opens it. */
export interface ChatElsewhere extends Omit<FoundByName, "at"> {
  readonly at: NonNullable<FoundByName["at"]>;
}

/** `found` without this folder's, which the list has itself; a server from before the places says none, and adds none. */
export const ofOtherFolders = (
  found: readonly FoundByName[],
  folder: FolderPath | null,
): readonly ChatElsewhere[] =>
  found.flatMap(({ at, ...chat }) =>
    at === undefined || at.folder === folder ? [] : [{ ...chat, at }],
  );

/**
 * The chats of other folders whose names fit `query`, asked once typing pauses. `asking` until the server has said what
 * it finds for what is typed now; until then the chats found for the words before stay, so that the list does not blink.
 * `failed` when it could not say.
 */
export function useOtherFolders(
  client: AppClient,
  query: string,
  folder: FolderPath | null,
): {
  readonly chats: readonly ChatElsewhere[];
  readonly asking: boolean;
  readonly failed: boolean;
} {
  const words = query.trim().slice(0, 200);
  const [answer, setAnswer] = useState<{
    readonly words: string;
    readonly chats: readonly FoundByName[];
    readonly failed: boolean;
  }>({ words: "", chats: [], failed: false });
  const asks = words !== "" && client.hasCapability("host.sessions-by-name");
  useEffect(() => {
    if (!asks) return;
    let alive = true;
    const soon = setTimeout(() => {
      client
        .port(SessionFileStore)
        .named({ typed: words, limit: MOST })
        .then(
          ({ chats }) => alive && setAnswer({ words, chats, failed: false }),
          () => alive && setAnswer({ words, chats: [], failed: true }),
        );
    }, PAUSE_MS);
    return () => {
      alive = false;
      clearTimeout(soon);
    };
  }, [client, asks, words]);
  return asks
    ? {
        chats: ofOtherFolders(answer.chats, folder),
        asking: answer.words !== words,
        failed: answer.failed,
      }
    : { chats: [], asking: false, failed: false };
}
