/**
 * This phone's quick prompts (the ⚡ panel), kept in a file of the app's own (`quick-prompts.json` in its documents):
 * the web app's starting set until changed, with its limits (`promptsFrom`).
 */
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { promptsFrom, STARTING_PROMPTS } from "../../ui/src/chat/quickPrompts";

const listeners = new Set<() => void>();
let current: readonly string[] | null = null;

const kept = () => new File(Paths.document, "quick-prompts.json");

/** What this phone keeps; the starting set when nothing, or nothing readable, is kept. */
function read(): readonly string[] {
  try {
    const file = kept();
    if (!file.exists) return STARTING_PROMPTS;
    const list: unknown = JSON.parse(file.textSync());
    if (!Array.isArray(list)) return STARTING_PROMPTS;
    const prompts = promptsFrom(list);
    return prompts.length === 0 ? STARTING_PROMPTS : prompts;
  } catch {
    return STARTING_PROMPTS;
  }
}

function snapshot(): readonly string[] {
  current ??= read();
  return current;
}

/** Keeps these prompts on this phone; null goes back to the starting set. */
export function setQuickPrompts(prompts: readonly string[] | null): void {
  const list = prompts === null ? [] : promptsFrom(prompts);
  const file = kept();
  if (list.length === 0) {
    if (file.exists) file.delete();
  } else {
    if (!file.exists) file.create();
    file.write(JSON.stringify(list));
  }
  current = null;
  for (const listener of listeners) listener();
}

/** The quick panel's prompts on this phone, following changes. */
export function useQuickPrompts(): readonly string[] {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, snapshot);
}
