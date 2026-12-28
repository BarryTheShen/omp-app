/**
 * The app loads itself again: for another theme, or into a downloaded update. Its screens go first, and every animation on
 * them: one that ran as the app reloaded ended the whole app (2026-12-26, right after pairing), since its next frame met
 * the half-closed animation library and threw where nothing catches. And it happens once: a second reload beside the first
 * ended the app too (2026-12-21).
 */
import { useSyncExternalStore } from "react";
import { restarting } from "./diagnostics";
import { markReload } from "./startLink";

/** Time for the screens to go and for the last frame of what moved on them. */
const SCREENS_GO_MS = 150;

let reloading = false;
const heard = new Set<() => void>();

function set(now: boolean): void {
  reloading = now;
  for (const tell of heard) tell();
}

/** Whether the app is about to load itself again: it shows no screen then (`App.tsx`). */
export function useReloading(): boolean {
  return useSyncExternalStore(
    (tell) => {
      heard.add(tell);
      return () => heard.delete(tell);
    },
    () => reloading,
  );
}

/** Reloads with `run`, once; the next launch must not take it for a crash. Rejects when it fails, and the screens are back. */
export async function reloadApp(why: string, run: () => Promise<void>): Promise<void> {
  if (reloading) return;
  restarting(why);
  set(true);
  await new Promise<void>((done) => setTimeout(done, SCREENS_GO_MS));
  markReload();
  try {
    await run();
  } catch (failure) {
    markReload(true);
    set(false);
    throw failure;
  }
}
