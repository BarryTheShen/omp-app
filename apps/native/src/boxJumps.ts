/**
 * Watches a message box on screen, every frame on the UI thread, and tells each jump of it (a `jump` event, with what
 * the app did around it), so a box that moves by itself is seen in real use, not only when someone notices it (2026-12-02:
 * "a detector that just looks at when the text bar teleport around"). The rule: the box stands on what is under it (the
 * keyboard, the home indicator, the ⚡ panel) and moves only as that does (`watchBox`); a frame where its height changes
 * by more than `GROW_PT` (more than a line at once) is a jump too. Each report names the box, the edge, how far, what the
 * keyboard did, and what happened on the box just before (`tag`: a send, the ⚡ panel, the `@` menu). It watches only
 * when turned on (Settings → App →
 * Debug log, `boxJumpsSwitch.ts`), while the box is laid out and its screen is in front: a box under another screen,
 * or not yet laid out, has no place to measure (Reanimated warned on each such frame, `LayoutMetrics`, 2026-12-02).
 */
import type { AppClient } from "@omp-app/client";
import { useCallback, useMemo, useRef } from "react";
import type { View } from "react-native";
import {
  type MeasuredDimensions,
  measure,
  runOnJS,
  type SharedValue,
  useAnimatedRef,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useBoxJumpsOn } from "./boxJumpsSwitch";
import { useKeyboardNow } from "./KeyboardNow";
import { unlessLaidOut } from "./laidOut";
import { UNSEEN, watchBox } from "./slides";
import { useWatching } from "./watching";

/** The bottom edge this much off its place is a jump. */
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

/** `under`: the room taken under the box now (`useKeyboardRoom`), and `extra`, the panel in the keyboard's place, with it. */
export function useBoxJumps(
  client: AppClient | null,
  box: "chat" | "workbench" | "thread" | "agent" | "question",
  under: SharedValue<number>,
  extra?: SharedValue<number>,
): BoxJumps {
  const ref = useAnimatedRef<View>();
  const { height: keyboardHeight, state: keyboardState } = useKeyboardNow();
  const last = useSharedValue(-1);
  const watch = useSharedValue(UNSEEN);
  const recent = useRef<{ readonly what: string; readonly at: number }[]>([]);
  const reported = useRef<number[]>([]);

  const report = useCallback(
    (edge: "bottom" | "height", moved: number, height: number, state: number) => {
      if (client === null) return;
      const now = Date.now();
      recent.current = recent.current.filter((each) => now - each.at < RECENT_MS);
      const tags = [...new Set(recent.current.map((each) => each.what))];
      // What was sent has left the box: it is one line high again.
      if (edge === "height" && moved < 0 && tags.includes("send")) return;
      const after = tags.length === 0 ? "" : ` after ${tags.join(", ")}`;
      const keyboardWas = `keyboard ${KEYBOARD_STATES[state] ?? "unknown"} at ${Math.round(height)}`;
      unlessLaidOut((from) => {
        reported.current = reported.current.filter((at) => now - at < 60_000);
        if (reported.current.length >= MOST_PER_MINUTE) return;
        reported.current.push(now);
        const event = {
          type: "jump",
          name: `message box (${box}, its ${edge}, ${keyboardWas}${after})`,
          px: Math.round(Math.abs(moved)),
        } as const;
        client.noteEvent(event, from);
      });
    },
    [client, box],
  );

  /** Said once for this box: which of its measures were no numbers. The simulated iPhones had some in each run. */
  const placeless = useSharedValue(false);
  const sayPlaceless = useCallback(
    (parts: string[]) =>
      client?.noteTrace({
        marks: {},
        gaps: [],
        supported: ["box-placeless", "native", box, ...parts],
      }),
    [client, box],
  );

  const frames = useFrameCallback(() => {
    "worklet";
    const shape = placeOf(ref);
    if (shape === null) {
      // Off screen or gone: where it shows again is not a jump.
      last.value = -1;
      watch.value = UNSEEN;
      return;
    }
    const taken = under.value + (extra?.value ?? 0);
    if (!Number.isFinite(shape.pageY + shape.height + taken)) {
      // No place either, and no jump: its reports said "0 points".
      last.value = -1;
      watch.value = UNSEEN;
      if (placeless.value) return;
      placeless.value = true;
      runOnJS(sayPlaceless)(
        [
          Number.isFinite(shape.pageY) ? "" : "top",
          Number.isFinite(shape.height) ? "" : "height",
          Number.isFinite(under.value) ? "" : "under",
          Number.isFinite(extra?.value ?? 0) ? "" : "panel",
          Number.isFinite(keyboardHeight.value) ? "" : "keyboard",
        ].filter((part) => part !== ""),
      );
      return;
    }
    const was = last.value;
    last.value = shape.height;
    const seen = watchBox(watch.value, shape.pageY + shape.height, taken, JUMP_PT);
    watch.value = seen.watch;
    const tell = (edge: "bottom" | "height", moved: number): void => {
      runOnJS(report)(edge, moved, keyboardHeight.value, keyboardState.value);
    };
    if (seen.jump !== null) tell("bottom", seen.jump);
    const grew = shape.height - was;
    if (was >= 0 && Math.abs(grew) > GROW_PT) tell("height", grew);
  }, false);

  // Watching only when turned on, while the box is laid out and its screen is in front.
  const onLayout = useWatching(useBoxJumpsOn(), (watching) => {
    // Where the box is when watching starts again is not a jump from where it was before.
    last.value = -1;
    watch.value = UNSEEN;
    frames.setActive(watching);
  });

  const tag = useCallback((what: string) => {
    recent.current.push({ what, at: Date.now() });
  }, []);
  return useMemo(() => ({ ref, onLayout, tag }), [ref, onLayout, tag]);
}
