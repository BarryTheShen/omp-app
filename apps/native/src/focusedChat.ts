/**
 * The chat on screen, for what omp does only inside a chat: Settings' sign-in to a provider and its MCP servers (the web
 * app's focused chat controller). The chat screen names its chat while it is up; null before any chat opened. With chats
 * side by side it is the one in front, and the side panel shows its details.
 */
import { useSyncExternalStore } from "react";
import { useLacks } from "../../ui/src/chat/useLacks";
import type { NativeChat } from "./chat";

const listeners = new Set<() => void>();
let current: NativeChat | null = null;

/** The chat screen names its chat (null when it goes); a newer chat replaces an older one. */
export function setFocusedChat(chat: NativeChat | null, was?: NativeChat): void {
  if (chat === null && current !== was) return;
  if (chat === current) return;
  current = chat;
  for (const listener of listeners) listener();
}

/** The chat on screen, following changes. */
export function useFocusedChat(): NativeChat | null {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => current,
  );
}

/** The chat on screen where omp runs it: what Settings does in one is omp's, and a chat of another program has none of it. */
export function useFocusedOmpChat(): NativeChat | null {
  const chat = useFocusedChat();
  return useLacks(chat).size === 0 ? chat : null;
}
