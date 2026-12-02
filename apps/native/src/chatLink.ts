/**
 * The app's own links: `ompapp-native://chat/<thread id>` opens that chat (a notification through Bark carries one,
 * from the server's `push/bark.ts`). Anything else is not a link to a chat.
 */
import type { ThreadId } from "@omp-app/contracts";

const CHAT_LINK = /^ompapp-native:\/\/chat\/([^/?#]+)\/?(?:[?#].*)?$/;

/** The link that opens a chat. */
export const chatLink = (threadId: string): string =>
  `ompapp-native://chat/${encodeURIComponent(threadId)}`;

/** The chat a link opens, or null. */
export function chatOfLink(url: string): ThreadId | null {
  const match = CHAT_LINK.exec(url);
  if (match === null) return null;
  try {
    const id = decodeURIComponent(match[1] ?? "");
    return id === "" ? null : (id as ThreadId);
  } catch {
    return null;
  }
}
