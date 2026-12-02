/**
 * The shared look's drawing choices, as the web app reads them (`look/sync.ts`): the style (`theme/style.ts`, how the
 * transcript is drawn apart from its colours) and whether runs of tool calls are grouped. Taken from the look every
 * device shares (`useThemeSync`), kept on the phone (`look-prefs.json` in the app's documents) so the first frame after
 * a launch is drawn in them.
 */
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

export interface LookPrefs {
  readonly style: string;
  readonly groupTools: boolean;
}

const DEFAULTS: LookPrefs = { style: "tern", groupTools: true };
const kept = () => new File(Paths.document, "look-prefs.json");

function read(): LookPrefs {
  try {
    const file = kept();
    if (!file.exists) return DEFAULTS;
    const parsed = JSON.parse(file.textSync()) as Partial<LookPrefs>;
    return {
      style: typeof parsed.style === "string" ? parsed.style : DEFAULTS.style,
      groupTools: typeof parsed.groupTools === "boolean" ? parsed.groupTools : DEFAULTS.groupTools,
    };
  } catch {
    return DEFAULTS;
  }
}

let now = read();
const listeners = new Set<() => void>();

/** The look's style and grouping, from the shared look; unchanged values change nothing. */
export function takeLookPrefs(next: LookPrefs): void {
  if (next.style === now.style && next.groupTools === now.groupTools) return;
  now = next;
  try {
    const file = kept();
    if (!file.exists) file.create();
    file.write(JSON.stringify(next));
  } catch {
    // Not kept: the look read at the next launch brings them again.
  }
  for (const listener of listeners) listener();
}

export function useLookPrefs(): LookPrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => now,
  );
}
