/**
 * Mention in chat (the Files screen's row menu): `@path ` goes into the open chat's message box. The chat screen on
 * show listens; there is one at a time.
 */
import { useEffect } from "react";

const listeners = new Set<(text: string) => void>();

/** Puts `text` into the open chat's box; false when no chat is open to take it. */
export function mentionInChat(text: string): boolean {
  for (const listener of listeners) listener(text);
  return listeners.size > 0;
}

/** The chat screen takes mentions while it is on screen. */
export function useMentions(take: (text: string) => void): void {
  useEffect(() => {
    listeners.add(take);
    return () => {
      listeners.delete(take);
    };
  }, [take]);
}
