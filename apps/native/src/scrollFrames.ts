import { type AppClient, noteStep } from "@omp-app/client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";
import { runOnJS, runOnUI, useFrameCallback, useSharedValue } from "react-native-reanimated";
import { smoothScrolls } from "./smoothness";

/**
 * How smoothly the chat scrolls under the finger, timed where it is drawn: each frame of the UI thread, from the finger
 * going down until the list rests. Counted on the JavaScript thread before, a scroll read as rough whenever that thread
 * was busy while the screen moved smoothly, and the list following a reply counted as a scroll (Dec 19 to 22). Told as a
 * `scroll` event: its longest frame and how many were late.
 */

/** A frame this long after the one before it is late: two missed at 60 a second. */
const LATE_MS = 33;

export interface ScrollFrames {
  /** The finger went down on the list. */
  readonly began: () => void;
  /** The list rests again. */
  readonly rested: () => void;
}

export function useScrollFrames(client: AppClient): ScrollFrames {
  const tally = useSharedValue({ frames: 0, worst: 0, late: 0 });
  const from = useRef<number | null>(null);
  const frames = useFrameCallback(({ timeSincePreviousFrame }) => {
    "worklet";
    if (timeSincePreviousFrame === null) return;
    const was = tally.value;
    tally.value = {
      frames: was.frames + 1,
      worst: Math.max(was.worst, timeSincePreviousFrame),
      late: was.late + (timeSincePreviousFrame > LATE_MS ? 1 : 0),
    };
  }, false);
  const tell = useCallback(
    (began: number, ms: number, count: number, worst: number, late: number) =>
      client.noteEvent(
        {
          type: "scroll",
          ms: Math.round(ms),
          frames: count,
          worstMs: Math.round(worst),
          slowFrames: late,
        },
        began,
      ),
    [client],
  );
  const began = useCallback(() => {
    if (from.current !== null) return;
    from.current = performance.now();
    smoothScrolls();
    tally.value = { frames: 0, worst: 0, late: 0 };
    frames.setActive(true);
  }, [frames, tally]);
  const rested = useCallback(() => {
    const started = from.current;
    if (started === null) return;
    from.current = null;
    frames.setActive(false);
    noteStep("scroll rests");
    const ms = performance.now() - started;
    runOnUI(() => {
      "worklet";
      const { frames: count, worst, late } = tally.value;
      if (count > 0) runOnJS(tell)(started, ms, count, worst, late);
    })();
  }, [frames, tally, tell]);
  useEffect(() => {
    // The app left mid-scroll: its next frame comes when it is back, and that gap is nobody's stutter.
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      from.current = null;
      frames.setActive(false);
    });
    return () => watch.remove();
  }, [frames]);
  return useMemo(() => ({ began, rested }), [began, rested]);
}
