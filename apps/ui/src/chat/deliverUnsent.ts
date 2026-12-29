import type { AppClient } from "@omp-app/client";
import { type FolderPath, ThreadId } from "@omp-app/contracts";
import { whenLinkQuiet } from "../linkQuiet";
import { isSending } from "./sendingHere";
import {
  beginsChat,
  newChatHome,
  UNSENT_FOR_MS,
  type UnsentHome,
  type UnsentMessage,
  unsentMessages,
} from "./unsent";

/** One newer than this is left to the window it was sent in, or to the screen that opens its chat again. */
const LEFT_TO_ITS_WINDOW_MS = 60_000;

/** Which chat has messages left: a saved one, or a new one to start in a folder, on a program (`key`: its pane's name). */
export type LeftIn =
  | { readonly threadId: ThreadId }
  | { readonly folder: FolderPath; readonly key: string; readonly harness?: string };

/** A chat opened only to send what it has left. */
interface OpenedChat {
  open(): Promise<void>;
  /** The open found no such chat on the server. */
  readonly isGone: boolean;
  whenSent(): Promise<void>;
  dispose(): Promise<void>;
}

function leftIn(home: UnsentHome, { folder, harness }: UnsentMessage): LeftIn | null {
  const id = home.slice(home.indexOf(":") + 1);
  if (beginsChat(home))
    return folder === null
      ? null
      : { folder, key: id, ...(harness === undefined ? {} : { harness }) };
  const threadId = ThreadId.safeParse(id);
  return threadId.success ? { threadId: threadId.data } : null;
}

/**
 * Sends what this device still has on its way in chats that no screen shows (the app was closed on them, or a pane
 * moved on while its chat still opened): each is opened (`chatIn`) behind the scenes until its messages are through. What
 * was for a chat the server does not have begins a new one in its folder: a new chat leaves nothing on the server until
 * something was said in it, and its first words waited here for good.
 * Looks once the app has started, again when a message it found then is due, and after a chat was let go of with a message
 * on its way. Returns the stop.
 */
export function deliverUnsent(client: AppClient, chatIn: (left: LeftIn) => OpenedChat): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lookIn = (ms: number): void => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => void look(), ms);
  };
  const look = async (): Promise<void> => {
    /** How long the oldest of those left to their window has until its turn comes. */
    let next: number | null = null;
    for (const [key, messages] of Object.entries(await unsentMessages.all())) {
      const home = key as UnsentHome;
      const due = (messages ?? []).find(({ at, withNextReply }) => {
        if (withNextReply) return false;
        const age = Date.now() - at;
        if (age < LEFT_TO_ITS_WINDOW_MS)
          next = Math.min(next ?? LEFT_TO_ITS_WINDOW_MS, LEFT_TO_ITS_WINDOW_MS - age);
        return age >= LEFT_TO_ITS_WINDOW_MS && age < UNSENT_FOR_MS;
      });
      if (stopped || due === undefined || unsentMessages.isAttended(home)) continue;
      if (beginsChat(home) && (await isSending(due.sendId))) {
        next ??= LEFT_TO_ITS_WINDOW_MS;
        continue;
      }
      const left = leftIn(home, due);
      if (left === null) continue;
      const chat = chatIn(left);
      // A chat that cannot open gives its messages back to a box that is not there: they stay kept.
      await chat.open().catch(() => undefined);
      await chat.whenSent();
      await chat.dispose();
      if (chat.isGone && "threadId" in left && due.folder !== null) {
        unsentMessages.move(home, newChatHome(left.threadId));
        next = 0;
      }
    }
    // Sent less than a minute before the app was closed: this start looked too soon, and nothing else would look again.
    if (next !== null) lookIn(next);
  };
  const stopFirst = whenLinkQuiet(client, () => void look());
  const stopLeft = unsentMessages.onLeft(() => lookIn(LEFT_TO_ITS_WINDOW_MS));
  return () => {
    stopped = true;
    stopFirst();
    stopLeft();
    clearTimeout(timer);
  };
}
