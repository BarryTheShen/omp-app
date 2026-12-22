/**
 * Watches a part of the screen that should hold still (the model chip, the model menu, a chat's top bar, the chat
 * list's first row), every frame on the UI thread as `boxJumps.ts` watches the message box, and reports each frame it
 * moves or changes size by more than `JUMP_PT` to the server's log (a `view-jump` trace). The owner: "everytime the UI
 * updates somehow (models loading in, new chats, or loading in new chats) it flashes and teleports around" (2026-12-20);
 * only the message box was watched. A move while its list scrolls is the reader's own: it is reported as such
 * (`while-scrolling`), not dropped, so a list that scrolls by itself still shows. Watching follows the same switch as the
 * box's (Settings → App → Debug log, on unless turned off).
 */
import type { AppClient } from "@omp-app/client";
import { AppPort } from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { isSlide } from "./slides";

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
  const dxBefore = useSharedValue(0);
  const since = useRef(0);

  const report = useCallback(
    (dx: number, dy: number, dw: number, dh: number, width: number, height: number) => {
      if (client === null) return;
      const now = Date.now();
      while (reported.length > 0 && now - (reported[0] ?? 0) >= 60_000) reported.shift();
      if (reported.length >= MOST_PER_MINUTE) return;
      reported.push(now);
      void client
        .port(AppPort)
        .reportClientTrace({
          marks: {
            dx: Math.round(Math.abs(dx)),
            dy: Math.round(Math.abs(dy)),
            dw: Math.round(Math.abs(dw)),
            dh: Math.round(Math.abs(dh)),
            width: Math.round(width),
            height: Math.round(height),
            shown_ms: since.current > 0 ? now - since.current : 0,
          },
          gaps: [],
          supported: [
            "view-jump",
            "native",
            `part-${part}`,
            dy < 0 ? "moved-up" : "moved-down",
            ...(scrolling?.() === true ? ["while-scrolling"] : []),
            ...(describe?.() ?? []),
          ],
        })
        .catch(() => undefined);
    },
    [client, part, scrolling, describe],
  );

  const frames = useFrameCallback(() => {
    "worklet";
    const shape = placeOf(ref);
    if (shape === null) {
      last.value = { x: 0, y: 0, width: -1, height: -1 };
      dxBefore.value = 0;
      return;
    }
    const was = last.value;
    last.value = { x: shape.pageX, y: shape.pageY, width: shape.width, height: shape.height };
    if (was.width < 0) return;
    const dx = shape.pageX - was.x;
    const dy = shape.pageY - was.y;
    const dw = shape.width - was.width;
    const dh = shape.height - was.height;
    const slides = isSlide({ dx, dy, dw, dh }, dxBefore.value);
    dxBefore.value = dx;
    if (slides) return;
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dw), Math.abs(dh)) > JUMP_PT)
      runOnJS(report)(dx, dy, dw, dh, shape.width, shape.height);
  }, false);

  const on = useBoxJumpsOn();
  const [laidOut, setLaidOut] = useState(false);
  const watching = on && laidOut;
  useEffect(() => {
    last.value = { x: 0, y: 0, width: -1, height: -1 };
    dxBefore.value = 0;
    if (watching) since.current = Date.now();
    frames.setActive(watching);
  }, [watching, frames, last, dxBefore]);
  const onLayout = useCallback(() => setLaidOut(true), []);
  return useMemo(() => ({ ref, onLayout }), [ref, onLayout]);
}
