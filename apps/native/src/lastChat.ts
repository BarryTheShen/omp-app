/**
 * The chat the app showed last, kept on the phone: a launch opens it again while the server still has it (listed, or
 * running). The chat list alone cannot say: a new chat has no file, so no row, until its first reply ends, and a launch
 * after the app was ended during that reply opened another chat (run 46826536840's break-kill check). With several side
 * by side (`chatPanes.ts`) the others are kept with it, in their order and with their widths.
 */
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { File, Paths } from "expo-file-system";
import type { KeptChat, KeptChats } from "./chatPanes";

const kept = () => new File(Paths.document, "last-chat.json");

/** One chat as the file holds it; null for anything else. */
function chatIn(value: unknown): KeptChat | null {
  if (typeof value !== "object" || value === null) return null;
  const { threadId, folder, share, home } = value as Partial<Record<keyof KeptChat, unknown>>;
  return typeof threadId === "string"
    ? {
        threadId: threadId as ThreadId,
        folder: (typeof folder === "string" ? folder : null) as FolderPath | null,
        share: typeof share === "number" && share > 0 ? share : 1,
        ...(typeof home === "string" ? { home } : {}),
      }
    : null;
}

/** The chats shown last, or null (none kept, or the file unreadable). */
export function lastChats(): KeptChats | null {
  try {
    const file = kept();
    if (!file.exists) return null;
    const value: unknown = JSON.parse(file.textSync());
    const front = chatIn(value);
    if (front === null) return null;
    const { chats, recent } = value as { readonly chats?: unknown; readonly recent?: unknown };
    const several = Array.isArray(chats) ? chats.flatMap((each) => chatIn(each) ?? []) : [];
    // One chat alone, as every phone keeps it; the front one is among the several, or the file is not whole.
    if (!several.some((each) => each.threadId === front.threadId))
      return { chats: [front], recent: [front.threadId] };
    const ids = Array.isArray(recent) ? recent.filter((id) => typeof id === "string") : [];
    return {
      chats: several,
      recent: [front.threadId, ...ids.filter((id) => id !== front.threadId)] as ThreadId[],
    };
  } catch {
    return null;
  }
}

/** Keeps the chats on screen as the ones to open at the next launch. */
export function rememberChats({ chats, recent }: KeptChats): void {
  const front = chats.find((each) => each.threadId === recent[0]);
  if (front === undefined) return;
  const { threadId, folder, home } = front;
  try {
    kept().write(
      JSON.stringify(
        chats.length === 1 ? { threadId, folder, home } : { threadId, folder, chats, recent },
      ),
    );
  } catch {
    // Not kept: the next launch opens the newest chat, as before.
  }
}
