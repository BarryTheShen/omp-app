/**
 * Each chat's usage numbers as omp gave them last (`usage-cache.json` in the app's documents): the Usage tab shows them
 * at once, and omp's answer replaces them when it comes. Over the owner's cross-border link that answer took 5 to 13 s,
 * and "This chat" said "Reading…" all that while (2026-12-20).
 */
import { File, Paths } from "expo-file-system";

/** How many chats' numbers are kept; the ones read longest ago go first. */
const KEPT_CHATS = 24;

const file = () => new File(Paths.document, "usage-cache.json");
let kept: Record<string, unknown> | null = null;

function all(): Record<string, unknown> {
  if (kept !== null) return kept;
  try {
    const on = file();
    kept = on.exists ? (JSON.parse(on.textSync()) as Record<string, unknown>) : {};
  } catch {
    kept = {};
  }
  return kept;
}

/** The numbers kept for a chat, or null. */
export function keptUsage<T>(threadId: string): T | null {
  return (all()[threadId] as T | undefined) ?? null;
}

/** Keeps a chat's numbers, newest last; past {@link KEPT_CHATS}, the oldest are forgotten. */
export function keepUsage(threadId: string, usage: unknown): void {
  const now = all();
  delete now[threadId];
  now[threadId] = usage;
  for (const oldest of Object.keys(now).slice(0, Math.max(0, Object.keys(now).length - KEPT_CHATS)))
    delete now[oldest];
  try {
    file().write(JSON.stringify(now));
  } catch {
    // Kept for this launch only: the next one reads omp's numbers first, as before.
  }
}

/** Forgets what was loaded, so the next read takes the file again (tests: a relaunch). */
export function forgetLoadedUsage(): void {
  kept = null;
}
