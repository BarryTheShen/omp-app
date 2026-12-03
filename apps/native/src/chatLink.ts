/**
 * The app's own links: `ompapp-native://chat/<thread id>` opens that chat (a notification through Bark carries one,
 * from the server's `push/bark.ts`), and `ompapp-native://thread/<id>?chat=<chat id>` opens a Workbench thread, from
 * the widget (GlanceKit's `GlanceThread.link`). Anything else is not one of them.
 */
import type { ThreadId, WorkThreadId } from "@omp-app/contracts";

const CHAT_LINK = /^ompapp-native:\/\/chat\/([^/?#]+)\/?(?:[?#].*)?$/;
const THREAD_LINK = /^ompapp-native:\/\/thread\/([^/?#]+)\/?(?:\?([^#]*))?(?:#.*)?$/;

/** The link that opens a chat. */
export const chatLink = (threadId: string): string =>
  `ompapp-native://chat/${encodeURIComponent(threadId)}`;

const decoded = (part: string | undefined): string | null => {
  try {
    const value = decodeURIComponent(part ?? "");
    return value === "" ? null : value;
  } catch {
    return null;
  }
};

/** The chat a link opens, or null. */
export function chatOfLink(url: string): ThreadId | null {
  const match = CHAT_LINK.exec(url);
  return match === null ? null : (decoded(match[1]) as ThreadId | null);
}

/** The Workbench thread a link opens, and the chat it belongs to when the link says; or null. */
export function threadOfLink(
  url: string,
): { readonly thread: WorkThreadId; readonly chat: ThreadId | null } | null {
  const match = THREAD_LINK.exec(url);
  if (match === null) return null;
  const thread = decoded(match[1]);
  if (thread === null) return null;
  const chat = new URLSearchParams(match[2] ?? "").get("chat");
  return {
    thread: thread as WorkThreadId,
    chat: chat === null || chat === "" ? null : (chat as ThreadId),
  };
}
