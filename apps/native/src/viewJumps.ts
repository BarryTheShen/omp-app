/**
 * Watches a part of the screen that should hold still (the model chip, the model menu, a chat's top bar, the chat
 * list's first row), every frame on the UI thread as `boxJumps.ts` watches the message box, and tells each frame it
 * moves or changes size by more than `JUMP_PT` as a `jump`, with what the app did around it (`recorder.ts`). The owner:
 * "everytime the UI updates somehow (models loading in, new chats, or loading in new chats) it flashes and teleports
 * around" (2026-12-20); only the message box was watched. A move while its list scrolls is the reader's own. Watching
 * follows the same switch as the box's (Settings → App → Debug log, on unless turned off).
 */
import type { AppClient } from "@omp-app/client";
import { useIsFocused } from "@react-navigation/native";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { View } from "react-native";
import {
  type MeasuredDimensions,
  measure,
  runOnJS,
  useAnimatedRef,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useBoxJumpsOn } from "./boxJumpsSwitch";
import { laidOutLately } from "./laidOut";
import { STILL, watchMove } from "./slides";

/** A move or a change of size this much in one frame is a jump. */
const JUMP_PT = 12;
/** At most this many reports a minute, over every part. */
const MOST_PER_MINUTE = 20;
const reported: number[] = [];

/** The view's place this frame, or null while it has none (as `boxJumps.ts` reads it). */
function placeOf(ref: ReturnType<typeof useAnimatedRef<View>>): MeasuredDimensions | null {
  "worklet";
  const read = (globalThis as { _measure?: (tag: number) => MeasuredDimensions | null })._measure;
  if (typeof read !== "function") return measure(ref);
  const tag = (ref as unknown as { value?: number | null }).value;
  return tag ? read(tag) : null;
}

export interface ViewJumps {
  /** On the part's `Animated.View`. */
  readonly ref: ReturnType<typeof useAnimatedRef<View>>;
  /** On the same view: watching starts once it is laid out. */
  readonly onLayout: () => void;
}

/**
 * `scrolling`: whether the list the part sits in is being scrolled now (its moves are then the reader's). `describe`:
 * what the part showed when it moved, as words for the report (sizes alone did not tell which of a chip's lines it was).
 */
export function useViewJumps(
  client: AppClient | null,
  part: "model-chip" | "model-menu" | "chat-top" | "chat-list-first",
  scrolling?: () => boolean,
  describe?: () => readonly string[],
): ViewJumps {
  const ref = useAnimatedRef<View>();
  const last = useSharedValue({ x: 0, y: 0, width: -1, height: -1 });
  const watch = useSharedValue(STILL);

  const report = useCallback(
    (dx: number, dy: number, dw: number, dh: number) => {
      // A move while its list scrolls is the reader's own, and so is one of a window whose columns just changed.
      if (client === null || scrolling?.() === true || laidOutLately()) return;
      const now = Date.now();
      while (reported.length > 0 && now - (reported[0] ?? 0) >= 60_000) reported.shift();
      if (reported.length >= MOST_PER_MINUTE) return;
      reported.push(now);
      const shown = describe?.() ?? [];
      client.noteEvent({
        type: "jump",
        name: `${part.replace(/-/g, " ")}${shown.length === 0 ? "" : ` (${shown.join(", ")})`}`,
        px: Math.round(Math.max(...[dx, dy, dw, dh].map(Math.abs))),
      });
    },
    [client, part, scrolling, describe],
  );

  const frames = useFrameCallback(() => {
    "worklet";
    const shape = placeOf(ref);
    if (shape === null) {
      last.value = { x: 0, y: 0, width: -1, height: -1 };
      watch.value = STILL;
      return;
    }
    const was = last.value;
    last.value = { x: shape.pageX, y: shape.pageY, width: shape.width, height: shape.height };
    if (was.width < 0) return;
    const dx = shape.pageX - was.x;
    const dy = shape.pageY - was.y;
    const dw = shape.width - was.width;
    const dh = shape.height - was.height;
    const seen = watchMove(watch.value, { dx, dy, dw, dh }, JUMP_PT);
    if (seen.watch !== watch.value) watch.value = seen.watch;
    if (seen.jump !== null) runOnJS(report)(seen.jump.dx, seen.jump.dy, seen.jump.dw, seen.jump.dh);
  }, false);

  const on = useBoxJumpsOn();
  const [laidOut, setLaidOut] = useState(false);
  // A page over this one (a thread's) hides the part: its screen is moved about under it.
  const inFront = useIsFocused();
  const watching = on && laidOut && inFront;
  useEffect(() => {
    last.value = { x: 0, y: 0, width: -1, height: -1 };
    watch.value = STILL;
    frames.setActive(watching);
  }, [watching, frames, last, watch]);
  const onLayout = useCallback(() => setLaidOut(true), []);
  return useMemo(() => ({ ref, onLayout }), [ref, onLayout]);
}
