/**
 * A chat's name in its top bar: the list's; for a chat the list does not hold (older than its newest ones, opened from a
 * search, a notification or a link), the one its own file gives, as on the web (`apps/ui/src/chat/chatTitle.ts`). It
 * said "Chat". One without a file is a new chat still, though the app was closed and opened since.
 */
import { AppFailure } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { noteSavedTitles, useSavedTitle } from "../../ui/src/chat/savedTitles";
import { lastSeen } from "../../ui/src/lastSeen";
import type { ChatTarget, NativeChat } from "./chat";
import { titleOf } from "./chatRows";

/** The new chat begun last, or the one last found without a file: a launch into it names it so before the server answers. */
const fileless = lastSeen<string>("chat-without-file", (stored) =>
  typeof stored === "string" ? stored : undefined,
);

/** `listed` is the list's name for it, or null; `open` once the chat is open, and its file known. */
export function useChatName(
  chat: NativeChat,
  { kind }: ChatTarget,
  listed: string | null,
  open: boolean,
): string {
  const existing = kind === "existing";
  const saved = useSavedTitle(existing ? chat.threadId : null);
  const [unwritten, setUnwritten] = useState(() => existing && chat.threadId === fileless.get());
  const unknown = existing && open && listed === null && saved === undefined;
  const begun = !existing && open ? chat.threadId : null;
  useEffect(() => {
    if (begun !== null) fileless.set(begun);
  }, [begun]);
  useEffect(() => {
    if (!unknown) return;
    chat.readRow().then(
      (row) => noteSavedTitles([[row.id, titleOf(row)]]),
      // A file that cannot be read leaves "Chat".
      (failure: unknown) => {
        if (!(failure instanceof AppFailure && failure.appError.code === "not_found")) return;
        setUnwritten(true);
        if (chat.threadId !== null) fileless.set(chat.threadId);
      },
    );
  }, [chat, unknown]);
  return listed ?? saved ?? (existing && !unwritten ? "Chat" : "New chat");
}
