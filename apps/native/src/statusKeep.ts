/**
 * The phone's copy of each status scope's sections (`status-cache.json` in the app's documents, `A0.status`): a panel
 * shows them at once, and the server's replace them when they come. Over the owner's cross-border link the first read
 * took 15 to 40 s, all of it "Reading…" before.
 */
import type { StatusScope } from "@omp-app/contracts";
import { File, Paths } from "expo-file-system";
import type { StatusKeep } from "../../ui/src/status/feed";

/** How many scopes are kept; the ones changed longest ago go first. */
const KEPT_SCOPES = 24;

const file = () => new File(Paths.document, "status-cache.json");
let kept: Record<string, Record<string, unknown>> | null = null;

function all(): Record<string, Record<string, unknown>> {
  if (kept !== null) return kept;
  try {
    const on = file();
    kept = on.exists ? (JSON.parse(on.textSync()) as Record<string, Record<string, unknown>>) : {};
  } catch {
    kept = {};
  }
  return kept;
}

/** Forgets what was read this launch: the server it is of was left. */
export function forgetLoadedStatus(): void {
  kept = null;
}

export const statusKeep: StatusKeep = {
  load: (scope: StatusScope) => all()[scope] ?? null,
  save: (scope: StatusScope, sections: Record<string, unknown>) => {
    const now = all();
    delete now[scope];
    now[scope] = sections;
    for (const oldest of Object.keys(now).slice(
      0,
      Math.max(0, Object.keys(now).length - KEPT_SCOPES),
    ))
      delete now[oldest];
    try {
      file().write(JSON.stringify(now));
    } catch {
      // Kept for this launch only.
    }
  },
};
