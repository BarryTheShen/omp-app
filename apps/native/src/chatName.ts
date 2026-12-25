/**
 * A chat's name in its top bar: the list's; for a chat the list does not hold (older than its newest ones, opened from a
 * search, a notification or a link), the one its own file gives, as on the web (`apps/ui/src/chat/chatTitle.ts`). It
 * said "Chat".
 */
import { useEffect } from "react";
import { noteSavedTitles, useSavedTitle } from "../../ui/src/chat/savedTitles";
import type { ChatTarget, NativeChat } from "./chat";
import { titleOf } from "./chatRows";

/** `listed` is the list's name for it, or null; `open` once the chat is open, and its file known. */
export function useChatName(
  chat: NativeChat,
  { kind }: ChatTarget,
  listed: string | null,
  open: boolean,
): string {
  const existing = kind === "existing";
  const saved = useSavedTitle(existing ? chat.threadId : null);
  const unknown = existing && open && listed === null && saved === undefined;
  useEffect(() => {
    if (!unknown) return;
    chat.readRow().then(
      (row) => noteSavedTitles([[row.id, titleOf(row)]]),
      // A file that cannot be read leaves "Chat".
      () => undefined,
    );
  }, [chat, unknown]);
  return listed ?? saved ?? (existing ? "Chat" : "New chat");
}
