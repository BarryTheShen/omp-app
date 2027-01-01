import type { AppClient } from "@omp-app/client";

export interface OpenChat {
  readonly threadId: string | null;
  /** The chat is shown again by another view: one that was left and only waits for an answer ends now. */
  givesWay?(): void;
}

/** The chats open on each connection (`NativeChat`), whose ids may still come or change. */
const OPEN = new WeakMap<AppClient, Set<OpenChat>>();

/**
 * The chats open on this connection. Each reads its own file and keeps its own copy, so a refresh of the kept chats
 * (`chatRefresh.ts`) leaves them out: one run as the app came back read the chat that was just opening once more, 30 to
 * 40 KB beside its own read (Dec 22).
 */
export function openChats(client: AppClient): Set<OpenChat> {
  let open = OPEN.get(client);
  if (open === undefined) {
    open = new Set();
    OPEN.set(client, open);
  }
  return open;
}
