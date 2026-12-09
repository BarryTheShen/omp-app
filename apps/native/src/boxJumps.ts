/**
 * Watches a message box on screen, every frame on the UI thread, and reports each jump to the server's log (a
 * `box-jump` trace), so a box that moves by itself is seen in real use, not only when someone notices it (2026-12-02:
 * "a detector that just looks at when the text bar teleport around"). The rule: the box stays put; only the keyboard
 * moves it, by as much as the keyboard moves in that frame. A frame where the box's bottom edge moves more than
 * `JUMP_PT` differently from the keyboard is a jump, and so is a frame where its height changes by more than `GROW_PT`
 * (more than a line at once). Each report names the box, the edge, how far, what the keyboard did, and what happened on
 * the box just before (`tag`: a send, the ⚡ panel, the `@` menu). It watches only when turned on (Settings → App →
 * Debug log, `boxJumpsSwitch.ts`), while the box is laid out and its screen is in front: a box under another screen,
 * or not yet laid out, has no place to measure (Reanimated warned on each such frame, `LayoutMetrics`, 2026-12-02).
 */
import type { AppClient } from "@omp-app/client";
import { AppPort } from "@omp-app/contracts";
import { NavigationContext } from "@react-navigation/native";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { View } from "react-native";
import {
  type MeasuredDimensions,
  measure,
  runOnJS,
  type SharedValue,
  useAnimatedKeyboard,
  useAnimatedRef,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useBoxJumpsOn } from "./boxJumpsSwitch";

/** A move of the bottom edge this much off the keyboard's in one frame is a jump. */
const JUMP_PT = 12;
/** A change of height this much in one frame is a jump too (a line is about 22 pt). */
const GROW_PT = 30;
/** What happened on the box this recently goes with a jump's report. */
const RECENT_MS = 600;
/** At most this many reports a minute: a box flying about for long says enough in twenty. */
const MOST_PER_MINUTE = 20;
/** Reanimated's keyboard states, by number (`KeyboardState`). */
const KEYBOARD_STATES = ["unknown", "opening", "open", "closing", "closed"] as const;

/**
 * The box's place this frame, or null while it has none: a chat switching under it, its screen changing. Reanimated's
 * `measure()` reads the same native `_measure` and warns at every null ("The view has some undefined … LayoutMetrics",
 * two at each chat switch in the app's error log, 2026-12-09); for this watcher a null is the expected off-screen case,
 * so it reads `_measure` itself (Reanimated 4.7) and falls back to `measure()` if that is ever gone.
 */
function placeOf(ref: ReturnType<typeof useAnimatedRef<View>>): MeasuredDimensions | null {
  "worklet";
  const read = (globalThis as { _measure?: (tag: number) => MeasuredDimensions | null })._measure;
  if (typeof read !== "function") return measure(ref);
  const tag = (ref as unknown as { value?: number | null }).value;
  return tag ? read(tag) : null;
}

export interface BoxJumps {
  /** On the box's `Animated.View`. */
  readonly ref: ReturnType<typeof useAnimatedRef<View>>;
  /** On the same view: watching starts once it is laid out. */
  readonly onLayout: () => void;
  /** Something happened on the box (`send`, `quick-open`, `menu`): a jump just after it names it. */
  readonly tag: (what: string) => void;
}

/**
 * `extra`: another height under the box that moves it on purpose (the chat box's ⚡ panel): its change in a frame is
 * expected of the box, as the keyboard's.
 */
export function useBoxJumps(
  client: AppClient | null,
  box: "chat" | "workbench" | "thread",
  extra?: SharedValue<number>,
): BoxJumps {
  const ref = useAnimatedRef<View>();
  const keyboard = useAnimatedKeyboard();
  const last = useSharedValue({ top: -1, bottom: -1, keyboard: 0, extra: 0, expected: 0 });
  const recent = useRef<{ readonly what: string; readonly at: number }[]>([]);
  const reported = useRef<number[]>([]);

  const report = useCallback(
    (edge: "bottom" | "height", moved: number, expected: number, height: number, state: number) => {
      if (client === null) return;
      const now = Date.now();
      reported.current = reported.current.filter((at) => now - at < 60_000);
      if (reported.current.length >= MOST_PER_MINUTE) return;
      reported.current.push(now);
      recent.current = recent.current.filter((each) => now - each.at < RECENT_MS);
      const tags = [...new Set(recent.current.map((each) => each.what))];
      void client
        .port(AppPort)
        .reportClientTrace({
          marks: {
            moved_pt: Math.round(Math.abs(moved)),
            expected_pt: Math.round(Math.abs(expected)),
            off_pt: Math.round(Math.abs(moved - expected)),
            keyboard_pt: Math.round(height),
          },
          gaps: [],
          supported: [
            "box-jump",
            "native",
            `box-${box}`,
            `edge-${edge}`,
            moved < 0 ? "moved-up" : "moved-down",
            `keyboard-${KEYBOARD_STATES[state] ?? "unknown"}`,
            ...tags.map((what) => `after-${what}`),
          ],
        })
        .catch(() => undefined);
    },
    [client, box],
  );

  const frames = useFrameCallback(() => {
    "worklet";
    const shape = placeOf(ref);
    if (shape === null) {
      // Off screen or gone: where it shows again is not a jump.
      last.value = { top: -1, bottom: -1, keyboard: 0, extra: 0, expected: 0 };
      return;
    }
    const top = shape.pageY;
    const bottom = shape.pageY + shape.height;
    const height = keyboard.height.value;
    const under = extra?.value ?? 0;
    const was = last.value;
    // The keyboard (and the panel) rising by k should lift the box's bottom by k (up is negative on screen).
    const expected = was.bottom < 0 ? 0 : -(height - was.keyboard + under - was.extra);
    last.value = { top, bottom, keyboard: height, extra: under, expected };
    if (was.bottom < 0) return;
    const moved = bottom - was.bottom;
    // The box's layout lands a frame after what moves it: a glide reads as "expected 58, moved 0", then "moved 58"
    // (the ⚡ panel), or two frames' worth at once (104 + 35 = 139 pt as the keyboard closed), 2026-12-02. So a move
    // that matches this frame's motion, the last frame's, or both is a glide, not a jump.
    const off = Math.min(
      Math.abs(moved - expected),
      Math.abs(moved - was.expected),
      Math.abs(moved - was.expected - expected),
    );
    if (off > JUMP_PT) runOnJS(report)("bottom", moved, expected, height, keyboard.state.value);
    const grew = bottom - top - (was.bottom - was.top);
    if (Math.abs(grew) > GROW_PT) runOnJS(report)("height", -grew, 0, height, keyboard.state.value);
  }, false);

  // Watching only when turned on, while the box is laid out and its screen is in front (a box outside any screen
  // counts as in front).
  const on = useBoxJumpsOn();
  const navigation = useContext(NavigationContext);
  const [front, setFront] = useState(() => navigation?.isFocused() ?? true);
  const [laidOut, setLaidOut] = useState(false);
  useEffect(() => {
    if (navigation === undefined) return;
    const shown = navigation.addListener("focus", () => setFront(true));
    const hidden = navigation.addListener("blur", () => setFront(false));
    return () => {
      shown();
      hidden();
    };
  }, [navigation]);
  const watching = on && front && laidOut;
  useEffect(() => {
    // Where the box is when watching starts again is not a jump from where it was before.
    last.value = { top: -1, bottom: -1, keyboard: 0, extra: 0, expected: 0 };
    frames.setActive(watching);
  }, [watching, frames, last]);

  const tag = useCallback((what: string) => {
    recent.current.push({ what, at: Date.now() });
  }, []);
  const onLayout = useCallback(() => setLaidOut(true), []);
  return useMemo(() => ({ ref, onLayout, tag }), [ref, onLayout, tag]);
}
