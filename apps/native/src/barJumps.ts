/**
 * A diagnostic while the chat's scroll bar jumps (2026-12-09): the bar's thumb sits at offset / (content - view) of its
 * track, so it jumps whenever the content's height changes under it (an older window read in above, rows measured at
 * another height than guessed) even while the reader's place on screen stays. Each scroll event where the thumb moved
 * more than JUMP of its track and the content's height changed goes to the server's log as a `bar-jump` trace: where
 * the thumb was and went, its size, the heights, and what was going on (a finger or a fling, an older window loading,
 * how many rows were drawn). At most one every GAP_MS and MOST a launch.
 */
import type { AppClient } from "@omp-app/client";
import { AppPort } from "@omp-app/contracts";
import { useCallback, useRef } from "react";

/** A move of the thumb this much of its track in one scroll event is a jump. */
const JUMP = 0.08;
const GAP_MS = 2000;
const MOST = 40;

export interface ScrollSample {
  readonly contentOffset: { readonly y: number };
  readonly contentSize: { readonly height: number };
  readonly layoutMeasurement: { readonly height: number };
}

export interface BarState {
  /** The reader's finger is down, or their fling still runs. */
  readonly moving: boolean;
  /** An older window is being read. */
  readonly loading: boolean;
  readonly rows: number;
}

/** Where the thumb's top is on its track (0 at the top, 1 at the bottom) and how much of the track it covers. */
function thumbOf(sample: ScrollSample): { readonly at: number; readonly size: number } | null {
  const content = sample.contentSize.height;
  const view = sample.layoutMeasurement.height;
  if (view <= 0 || content <= view) return null;
  const at = Math.min(1, Math.max(0, sample.contentOffset.y / (content - view)));
  return { at, size: view / content };
}

export function useBarJumps(
  client: AppClient,
  state: () => BarState,
): (sample: ScrollSample) => void {
  const last = useRef<{ at: number; size: number; content: number; offset: number } | null>(null);
  const told = useRef({ count: 0, at: 0 });
  return useCallback(
    (sample: ScrollSample) => {
      const thumb = thumbOf(sample);
      const content = sample.contentSize.height;
      const offset = sample.contentOffset.y;
      const was = last.current;
      last.current = thumb === null ? null : { ...thumb, content, offset };
      if (thumb === null || was === null) return;
      const grew = content - was.content;
      if (Math.abs(thumb.at - was.at) < JUMP || Math.abs(grew) < 1) return;
      const now = Date.now();
      if (told.current.count >= MOST || now - told.current.at < GAP_MS) return;
      told.current.count += 1;
      told.current.at = now;
      const { moving, loading, rows } = state();
      void client
        .port(AppPort)
        .reportClientTrace({
          marks: {
            from_pct: Math.round(was.at * 100),
            to_pct: Math.round(thumb.at * 100),
            size_from_pct: Math.round(was.size * 100),
            size_to_pct: Math.round(thumb.size * 100),
            content_from: Math.round(was.content),
            content_to: Math.round(content),
            offset_from: Math.round(was.offset),
            offset_to: Math.round(offset),
            // How far the reader's place moved on screen: the offset's change less the height added above it.
            seen: Math.round(Math.abs(offset - was.offset - grew)),
            rows,
          },
          gaps: [],
          supported: [
            "bar-jump",
            "native",
            moving ? "moving" : "at-rest",
            loading ? "older-loading" : "older-idle",
            grew > 0 ? "content-grew" : "content-shrank",
          ],
        })
        .catch(() => undefined);
    },
    [client, state],
  );
}
