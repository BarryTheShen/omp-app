import type { AppClient } from "@omp-app/client";
import { type FolderPath, ThreadId } from "@omp-app/contracts";
import { whenLinkQuiet } from "../linkQuiet";
import { UNSENT_FOR_MS, type UnsentHome, unsentMessages } from "./unsent";

/** One newer than this is left to the window it was sent in, or to the screen that opens its chat again. */
const LEFT_TO_ITS_WINDOW_MS = 60_000;

/** Which chat has messages left: a saved one, or a new one to start in a folder (`key`: its pane's name). */
export type LeftIn =
  | { readonly threadId: ThreadId }
  | { readonly folder: FolderPath; readonly key: string };

/** A chat opened only to send what it has left. */
interface OpenedChat {
  open(): Promise<void>;
  whenSent(): Promise<void>;
  dispose(): Promise<void>;
}

function leftIn(home: UnsentHome, folder: FolderPath | null): LeftIn | null {
  const id = home.slice(home.indexOf(":") + 1);
  if (home.startsWith("new-chat:")) return folder === null ? null : { folder, key: id };
  const threadId = ThreadId.safeParse(id);
  return threadId.success ? { threadId: threadId.data } : null;
}

/**
 * Sends what this device still has on its way in chats that no screen shows (the app was closed on them, or a pane
 * moved on while its chat still opened): each is opened (`chatIn`) behind the scenes until its messages are through.
 * Looks once the app has started, and after a chat was let go of with a message on its way. Returns the stop.
 */
export function deliverUnsent(client: AppClient, chatIn: (left: LeftIn) => OpenedChat): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = async (): Promise<void> => {
    for (const [key, messages] of Object.entries(await unsentMessages.all())) {
      const home = key as UnsentHome;
      const due = (messages ?? []).find(({ at, withNextReply }) => {
        if (withNextReply) return false;
        const age = Date.now() - at;
        return age >= LEFT_TO_ITS_WINDOW_MS && age < UNSENT_FOR_MS;
      });
      if (stopped || due === undefined || unsentMessages.isAttended(home)) continue;
      const left = leftIn(home, due.folder);
      if (left === null) continue;
      const chat = chatIn(left);
      // A chat that cannot open gives its messages back to a box that is not there: they stay kept.
      await chat.open().catch(() => undefined);
      await chat.whenSent();
      await chat.dispose();
    }
  };
  const stopFirst = whenLinkQuiet(client, () => void look());
  const stopLeft = unsentMessages.onLeft(() => {
    clearTimeout(timer);
    timer = setTimeout(() => void look(), LEFT_TO_ITS_WINDOW_MS);
  });
  return () => {
    stopped = true;
    stopFirst();
    stopLeft();
    clearTimeout(timer);
  };
}
