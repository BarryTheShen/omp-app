/**
 * The chat the app showed last, kept on the phone: a launch opens it again while the server still has it (listed, or
 * running). The chat list alone cannot say: a new chat has no file, so no row, until its first reply ends, and a launch
 * after the app was ended during that reply opened another chat (run 46826536840's break-kill check).
 */
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { File, Paths } from "expo-file-system";

export interface LastChat {
  readonly threadId: ThreadId;
  readonly folder: FolderPath | null;
}

const kept = () => new File(Paths.document, "last-chat.json");

/** The chat shown last, or null (none kept, or the file unreadable). */
export function lastChat(): LastChat | null {
  try {
    const file = kept();
    if (!file.exists) return null;
    const value = JSON.parse(file.textSync()) as Partial<LastChat>;
    return typeof value.threadId === "string"
      ? {
          threadId: value.threadId as ThreadId,
          folder: (value.folder ?? null) as FolderPath | null,
        }
      : null;
  } catch {
    return null;
  }
}

/** Keeps the chat on screen as the one to open at the next launch. */
export function rememberChat(chat: LastChat): void {
  try {
    kept().write(JSON.stringify(chat));
  } catch {
    // Not kept: the next launch opens the newest chat, as before.
  }
}
