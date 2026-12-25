import type { ThreadId } from "@omp-app/contracts";
import { useSyncExternalStore } from "react";
import { firstPromptOf } from "./firstPrompts";

/**
 * Each saved chat's name as the chat list reads it from its file (`titleOf`: the name it was given, omp's name, else its
 * first message), so that the chat has the same name wherever it is named (#2829). A chat not saved yet has none here.
 */
const titles = new Map<ThreadId, string>();
const listeners = new Set<() => void>();

/** The list read these chats' names. */
export function noteSavedTitles(named: Iterable<readonly [ThreadId, string]>): void {
  let changed = false;
  for (const [id, title] of named) {
    if (titles.get(id) === title) continue;
    titles.set(id, title);
    changed = true;
  }
  if (changed) for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A chat's name where a notice tells of it: as the list has it, else as the server says it (`told`), else its first message. */
export const chatNamed = (id: ThreadId, told: string | null = null): string =>
  titles.get(id) ?? told ?? firstPromptOf(id) ?? "New chat";

/** The chat's name from its file, kept current as the list reads it again; undefined before the chat is saved. */
export function useSavedTitle(threadId: ThreadId | null): string | undefined {
  return useSyncExternalStore(subscribe, () =>
    threadId === null ? undefined : titles.get(threadId),
  );
}
