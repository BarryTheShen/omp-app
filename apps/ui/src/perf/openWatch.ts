import type { AppClient } from "@omp-app/client";
import { AppPort } from "@omp-app/contracts";

/** A chat not live this long after its open began is reported stuck (the slow-load alarm tells of it). */
export const OPEN_STUCK_MS = 120_000;

/** One chat open watched: ended by `live` or `stop`; `offlineMs`, how long of it the link to the server was down. */
export interface OpenWatch {
  readonly live: () => void;
  readonly stop: () => void;
  readonly offlineMs: () => number;
}

/**
 * Watches one chat's open: not live within {@link OPEN_STUCK_MS}, it is reported as a `trace` tagged `chat-open-stuck`
 * with the steps it reached (`marks`), how long it waited and how long the link was down meanwhile (`offline_ms`), which
 * the server's alarm tells the main chat of. `live` (the open's own `chat-open` trace goes then, with `offlineMs`) or
 * `stop` (the chat was closed first) ends the watch. An open that waits on a lost link is then told apart from one the
 * server or omp was slow to answer (the owner, Dec 19: "Sometimes it takes forever").
 */
export function watchOpen(
  client: AppClient,
  tags: readonly string[],
  marks: () => Readonly<Record<string, number>>,
): OpenWatch {
  const started = Date.now();
  let down = 0;
  let downSince: number | null = null;
  let ended: number | null = null;
  // Told the state at once, then each change.
  const stopState = client.onConnectionState(({ state }) => {
    const now = Date.now();
    if (state === "open") {
      if (downSince !== null) down += now - downSince;
      downSince = null;
    } else downSince ??= now;
  });
  const offlineMs = (): number =>
    down + (downSince === null ? 0 : (ended ?? Date.now()) - downSince);
  const timer = setTimeout(() => {
    // A timer that ran late (the device slept) or a page out of sight (a background pane) is no stuck open.
    if (Date.now() - started > OPEN_STUCK_MS + 30_000) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    void client
      .port(AppPort)
      .reportClientTrace({
        marks: { ...marks(), waited_ms: OPEN_STUCK_MS, offline_ms: offlineMs() },
        gaps: [],
        supported: ["chat-open-stuck", ...tags],
      })
      .catch(() => undefined);
  }, OPEN_STUCK_MS);
  const stop = (): void => {
    if (ended !== null) return;
    ended = Date.now();
    clearTimeout(timer);
    stopState();
  };
  return { live: stop, stop, offlineMs };
}
