import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient } from "@omp-app/client";
import { type SessionFilePath, SessionFileStore, type ThreadId } from "@omp-app/contracts";
import { firstWindowBytes, WINDOW_OUTPUT_BYTES } from "./controller";
import { isOpenInPage, keepWindow, keptNow, refreshWindow } from "./windowCache";

/** A chat read ahead in the last half minute is not read again. */
const FRESH_MS = 30_000;
const readAt = new Map<ThreadId, number>();

/**
 * Reads a chat's newest window ahead (the pointer rests on it in the list) and keeps it, so opening the chat shows it at
 * once. Failures are of no consequence: opening reads the file anyway. A chat open in this page reads its own, and is
 * left to it: the pointer rests on the row just clicked, and reading that chat ahead while it opened sent its window
 * twice (50 KB beside the open's own read on a slow link, Dec 20).
 */
export function prefetchWindow(
  client: AppClient,
  threadId: ThreadId,
  sessionFile: SessionFilePath,
): void {
  if (isOpenInPage(threadId)) return;
  const now = Date.now();
  if ((readAt.get(threadId) ?? 0) > now - FRESH_MS) return;
  readAt.set(threadId, now);
  client
    .port(SessionFileStore)
    .readEntryWindow({
      sessionFile,
      byteBudget: firstWindowBytes(client),
      outputBytes: WINDOW_OUTPUT_BYTES,
    })
    .then((window) =>
      keepWindow(threadId, {
        entries: window.entries as unknown as SessionEntry[],
        hasOlder: window.hasOlder,
      }),
    )
    .catch(() => readAt.delete(threadId));
}

let refreshing = Promise.resolve();

/**
 * Reads again the newest window of a chat whose turn just ended, when this browser keeps a copy of it: the copy is what
 * opening the chat (or the page reloading) shows first, and it would otherwise lack the reply until the chat is opened
 * and its file read over the link. A chat open in this page reads its own (`isOpenInPage`), and is left to it. One read
 * at a time; failures are of no consequence (opening reads the file anyway). Resolves once done.
 */
export function refreshKeptWindow(
  client: AppClient,
  threadId: ThreadId,
  sessionFile: SessionFilePath,
): Promise<void> {
  refreshing = refreshing
    .then(async () => {
      if (isOpenInPage(threadId) || !(await keptNow(threadId))) return;
      const window = await client.port(SessionFileStore).readEntryWindow({
        sessionFile,
        byteBudget: firstWindowBytes(client),
        outputBytes: WINDOW_OUTPUT_BYTES,
      });
      await refreshWindow(threadId, {
        entries: window.entries as unknown as SessionEntry[],
        hasOlder: window.hasOlder,
      });
    })
    .catch(() => undefined);
  return refreshing;
}
