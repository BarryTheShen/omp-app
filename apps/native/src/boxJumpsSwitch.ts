/**
 * Whether the message boxes are watched for jumps (`boxJumps.ts`): on unless turned off in Settings → App → Debug log
 * so every jump is found, kept on this phone
 * (`box-jumps.json` in the app's documents). It measures the box each frame only while the box is drawn and in front.
 */
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

const kept = () => new File(Paths.document, "box-jumps.json");

function read(): boolean {
  try {
    const file = kept();
    return !file.exists || JSON.parse(file.textSync()) !== false;
  } catch {
    return true;
  }
}

let on = read();
const listeners = new Set<() => void>();

/** Turns the watching on or off, here and for next time. */
export function setBoxJumpsOn(next: boolean): void {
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

/** Whether the boxes are watched, followed. */
export function useBoxJumpsOn(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => on,
  );
}
