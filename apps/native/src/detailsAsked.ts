/**
 * What the chat list or a helper's screen asks of a chat's details on a phone: to open on a module, or to step aside
 * (null). The chat's screen takes it, at once or as it comes up; only the last one asked waits.
 */
import type { ThreadId } from "@omp-app/contracts";
import type { DetailsTab } from "./panelTabs";

let asked: { readonly chat: ThreadId; readonly tab: DetailsTab | null } | null = null;
const listeners = new Set<() => void>();

export function askDetails(chat: ThreadId, tab: DetailsTab | null): void {
  asked = { chat, tab };
  for (const listener of [...listeners]) listener();
}

/** Hears what is asked of `chat`'s details from now on, and what waits for them; returns the stop. */
export function onDetailsAsked(chat: ThreadId, take: (tab: DetailsTab | null) => void): () => void {
  const look = (): void => {
    if (asked?.chat !== chat) return;
    const { tab } = asked;
    asked = null;
    take(tab);
  };
  listeners.add(look);
  look();
  return () => void listeners.delete(look);
}
