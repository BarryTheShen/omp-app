import type { AppClient } from "@omp-app/client";
import { AppPort } from "@omp-app/contracts";

/** A chat not live this long after its open began is reported stuck (the slow-load alarm tells of it). */
export const OPEN_STUCK_MS = 120_000;

/**
 * Watches one chat's open: not live within {@link OPEN_STUCK_MS}, it is reported as a `trace` tagged `chat-open-stuck`
 * with the steps it reached (`marks`) and how long it waited, which the server's alarm tells the main chat of. `live`
 * (the open's own `chat-open` trace goes then) or `stop` (the chat was closed first) ends the watch.
 */
export function watchOpen(
  client: AppClient,
  tags: readonly string[],
  marks: () => Readonly<Record<string, number>>,
): { readonly live: () => void; readonly stop: () => void } {
  const started = Date.now();
  const timer = setTimeout(() => {
    // A timer that ran late (the device slept) or a page out of sight (a background pane) is no stuck open.
    if (Date.now() - started > OPEN_STUCK_MS + 30_000) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    void client
      .port(AppPort)
      .reportClientTrace({
        marks: { ...marks(), waited_ms: OPEN_STUCK_MS },
        gaps: [],
        supported: ["chat-open-stuck", ...tags],
      })
      .catch(() => undefined);
  }, OPEN_STUCK_MS);
  const stop = (): void => clearTimeout(timer);
  return { live: stop, stop };
}
