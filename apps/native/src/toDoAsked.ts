/**
 * Whether a round of questions (`QuestionRound.tsx`) asks what the person has to do themselves too: not unless turned on
 * in the list of those (`ToDoScreen.tsx`), kept on this phone (`round-asks-to-do.json` in the app's documents).
 */
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

const kept = () => new File(Paths.document, "round-asks-to-do.json");

function read(): boolean {
  try {
    const file = kept();
    return file.exists && JSON.parse(file.textSync()) === true;
  } catch {
    return false;
  }
}

let on = read();
const listeners = new Set<() => void>();

export function setToDoAsked(next: boolean): void {
  on = next;
  try {
    const file = kept();
    if (!file.exists) file.create();
    file.write(JSON.stringify(next));
  } catch {
    // Not kept: it holds until the app closes.
  }
  for (const listener of listeners) listener();
}

export function useToDoAsked(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => on,
  );
}
