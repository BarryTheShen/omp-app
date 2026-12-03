/**
 * Whether the message boxes are watched for jumps (`boxJumps.ts`): off unless turned on in Settings → App → Debug log,
 * kept on this phone (`box-jumps.json` in the app's documents). A diagnostic: it measures every frame, which Reanimated
 * warns about whenever a box is not drawn, so it runs only where someone looks for jumps.
 */
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

const kept = () => new File(Paths.document, "box-jumps.json");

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
