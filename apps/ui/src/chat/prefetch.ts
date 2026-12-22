import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient } from "@omp-app/client";
import {
  type EntryId,
  type SessionFilePath,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import { firstWindowBytes } from "./controller";
import { keptTail } from "./store";
import {
  type CachedWindow,
  cachedWindow,
  isOpenInPage,
  keepWindow,
  keptNow,
  refreshWindow,
} from "./windowCache";
import { windowCuts } from "./windowCuts";

/** A chat read ahead in the last half minute is not read again. */
const FRESH_MS = 30_000;
const readAt = new Map<ThreadId, number>();

/**
 * A chat's newest window for the copy this browser keeps: only what came after that copy crosses the link, where the
 * server can say (`host.window-since`), and joins it.
 */
async function readNewest(
  client: AppClient,
  threadId: ThreadId,
  sessionFile: SessionFilePath,
): Promise<CachedWindow> {
  const kept = await cachedWindow(threadId);
  const newest = client.hasCapability("host.window-since") ? kept?.entries.at(-1)?.id : undefined;
  const byteBudget = firstWindowBytes(client);
  const window = await client.port(SessionFileStore).readEntryWindow({
    sessionFile,
    byteBudget,
    ...windowCuts(client),
    ...(newest === undefined ? {} : { since: newest as EntryId }),
  });
  const entries = window.entries as unknown as SessionEntry[];
  if (kept === undefined || window.since !== "found") return { entries, hasOlder: window.hasOlder };
  const all = [...kept.entries, ...entries];
  const shown = keptTail(all, byteBudget);
  return { entries: shown, hasOlder: kept.hasOlder || shown.length < all.length };
}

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
  readNewest(client, threadId, sessionFile)
    .then((window) => keepWindow(threadId, window))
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
      await refreshWindow(threadId, await readNewest(client, threadId, sessionFile));
    })
    .catch(() => undefined);
  return refreshing;
}
