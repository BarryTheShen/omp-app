import { AppPort } from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import type { ChatController } from "../chat/controller";
import { clientTags, frameMarks, watchFrames } from "../perf/frames";

/** How long after its first part shows a log is still watched: what draws late, and a first scroll. */
const AFTER_SHOWN_MS = 1_500;
/** At most this many reports per page load, so the log keeps a sample. */
const MOST_REPORTS = 20;
let sent = 0;

/**
 * Measures opening a subagent's log in the Agent Hub for the server's debug log (an `agent-open` trace): the frames from
 * the click until {@link AFTER_SHOWN_MS} after its first part shows, how long that part took to show, and how many
 * entries it holds. A test machine's headless WebKit stalled about 1.2 s on a big log's first open while loading nothing:
 * the desktop window on the machine it runs on says whether it does too, and on which part. `shownEntries` is null until
 * the first part shows.
 */
export function useAgentOpenTrace(
  controller: ChatController,
  shownEntries: number | null,
  running: boolean,
): void {
  const watch = useRef<{
    readonly frames: ReturnType<typeof watchFrames>;
    readonly started: number;
  } | null>(null);
  const facts = useRef({ shownEntries, running });
  facts.current = { shownEntries, running };
  useEffect(() => {
    if (sent >= MOST_REPORTS) return;
    watch.current = { frames: watchFrames(), started: performance.now() };
    return () => {
      watch.current?.frames.stop();
      watch.current = null;
    };
  }, []);
  const shown = shownEntries !== null;
  useEffect(() => {
    const at = watch.current;
    if (!shown || at === null) return;
    const shownMs = performance.now() - at.started;
    const timer = setTimeout(() => {
      if (watch.current !== at) return;
      watch.current = null;
      const stats = at.frames.stop();
      sent += 1;
      void controller.client
        .port(AppPort)
        .reportClientTrace({
          marks: {
            ...frameMarks(stats),
            shown_ms: Math.round(shownMs),
            entries: facts.current.shownEntries ?? 0,
          },
          gaps: [],
          supported: ["agent-open", facts.current.running ? "running" : "ended", ...clientTags()],
        })
        .catch(() => undefined);
    }, AFTER_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [controller, shown]);
}
