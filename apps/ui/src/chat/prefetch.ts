import type { AppClient } from "@omp-app/client";
import {
  type EntryId,
  type SessionEntryWindow,
  type SessionFilePath,
  SessionFileStore,
  type ThreadId,
} from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import { firstWindowBytes } from "./controller";
import { type Copies, versionOf } from "./keepCurrent";
import { keptTail } from "./store";
import {
  type CachedWindow,
  cachedWindow,
  isOpenInPage,
  keepWindow,
  updateWindow,
  writtenWindow,
} from "./windowCache";
import { windowCuts } from "./windowCuts";

/** A chat read ahead in the last half minute is not read again. */
const FRESH_MS = 30_000;
const readAt = new Map<ThreadId, number>();

/** A window read of a chat with the copy it goes on from (`since: "found"`), else on its own. */
function joined(
  kept: CachedWindow | undefined,
  window: Pick<SessionEntryWindow, "entries" | "hasOlder" | "since">,
  bytes: number,
): CachedWindow {
  const entries = window.entries as unknown as SessionEntry[];
  if (kept === undefined || window.since !== "found") return { entries, hasOlder: window.hasOlder };
  // What the chat itself kept meanwhile, on screen for a moment, is there already.
  const held = new Set(kept.entries.map((entry) => entry.id));
  const all = [...kept.entries, ...entries.filter((entry) => !held.has(entry.id))];
  const shown = keptTail(all, bytes);
  return { entries: shown, hasOlder: kept.hasOlder || shown.length < all.length };
}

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
  return joined(kept, window, byteBudget);
}

/** This browser's copies, for what keeps them current while their chats are not on screen (`keepCurrent.ts`). */
export function browserCopies(client: AppClient): Copies {
  return {
    get byteBudget() {
      return firstWindowBytes(client);
    },
    newest: async (id) => (await writtenWindow(id))?.entries.at(-1)?.id as EntryId | undefined,
    stale: async (session) => (await writtenWindow(session.id))?.version !== versionOf(session),
    keep: (id, window, version) =>
      updateWindow(id, (kept) => {
        // It went on from a copy that is gone since (the chat was deleted): nothing to join.
        if (kept === undefined && window.since === "found") return undefined;
        const next = joined(kept, window, firstWindowBytes(client));
        return version === undefined ? next : { ...next, version };
      }),
    onScreen: isOpenInPage,
  };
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
