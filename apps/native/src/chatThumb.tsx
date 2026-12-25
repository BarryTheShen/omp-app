/**
 * The chat's own scroll thumb (2026-12-09). iOS places its bar at offset / (content - view), and a chat's content
 * height is a guess until its rows are drawn: rows measured at other heights than guessed moved it by 200,000 pt in one
 * frame, and each older window read in above moved and shrank it, so the bar jumped while the text under the reader
 * stayed (bar-jump traces, test iPhone). This thumb is placed by entries instead (`thumbPlace.ts`), shows while the list
 * moves and fades as iOS's does, and tells any jump of its own (a `jump` event), its numbers in a `bar-jump` trace.
 */
import type { AppClient } from "@omp-app/client";
import { forwardRef, useCallback, useImperativeHandle, useRef } from "react";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { colors } from "./theme";
import { type ThumbPlace, thumbJumped } from "./thumbPlace";

/** The thumb's shortest length, as iOS's. */
const MIN_THUMB = 36;
/** How long the thumb stays after the list comes to rest. */
const SHOWN_MS = 900;
const REPORT_GAP_MS = 2000;
const MOST_REPORTS = 40;

export interface ChatThumbHandle {
  /**
   * The list scrolled (by the reader or the app): the thumb shows at this place, `moved` points from the last one, of
   * the `room` the list can scroll;
   * `inputs` (what the place was worked out from) go with a jump's report.
   */
  readonly place: (
    place: ThumbPlace,
    moved: number,
    view: number,
    room: number,
    inputs: Readonly<Record<string, number>>,
  ) => void;
}

interface Props {
  readonly top: number;
  readonly bottom: number;
  readonly client: AppClient;
}

export const ChatThumb = forwardRef<ChatThumbHandle, Props>(function ChatThumb(
  { top, bottom, client },
  ref,
) {
  const track = useSharedValue(0);
  const at = useSharedValue(1);
  const size = useSharedValue(1);
  const opacity = useSharedValue(0);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef<{ place: ThumbPlace; inputs: Readonly<Record<string, number>> } | null>(null);
  const told = useRef({ count: 0, at: 0 });

  const report = useCallback(
    (
      from: { place: ThumbPlace; inputs: Readonly<Record<string, number>> },
      to: { place: ThumbPlace; inputs: Readonly<Record<string, number>> },
      moved: number,
    ) => {
      const now = Date.now();
      if (told.current.count >= MOST_REPORTS || now - told.current.at < REPORT_GAP_MS) return;
      told.current = { count: told.current.count + 1, at: now };
      client.noteEvent({
        type: "jump",
        name: "scroll bar",
        px: Math.round(Math.abs(to.place.at - from.place.at) * track.value),
      });
      client.noteTrace({
        marks: {
          from_pct: Math.round(from.place.at * 100),
          to_pct: Math.round(to.place.at * 100),
          size_from_pct: Math.round(from.place.size * 100),
          size_to_pct: Math.round(to.place.size * 100),
          moved: Math.round(Math.abs(moved)),
          ...Object.fromEntries(
            Object.entries(from.inputs).map(([name, value]) => [`${name}_from`, Math.round(value)]),
          ),
          ...Object.fromEntries(
            Object.entries(to.inputs).map(([name, value]) => [`${name}_to`, Math.round(value)]),
          ),
        },
        gaps: [],
        supported: ["bar-jump", "native", "chat-thumb"],
      });
    },
    [client, track],
  );

  useImperativeHandle(
    ref,
    () => ({
      place: (place, moved, view, room, inputs) => {
        // Everything on screen: no thumb, as iOS shows none.
        if (place.size >= 1) {
          last.current = null;
          return;
        }
        const was = last.current;
        const now = { place, inputs };
        last.current = now;
        if (
          was !== null &&
          Math.abs(moved) < view / 2 &&
          thumbJumped(was.place, place, moved, room)
        )
          report(was, now, moved);
        at.value = place.at;
        size.value = place.size;
        opacity.value = withTiming(1, { duration: 80 });
        if (hide.current !== null) clearTimeout(hide.current);
        hide.current = setTimeout(() => {
          opacity.value = withTiming(0, { duration: 250 });
          // Out of sight it goes where it likes: it shows again where the chat stands by then (Dec 24: 30 entries more
          // while the app was away, a row opened, each told as a jump of 80 to 110 pt).
          last.current = null;
        }, SHOWN_MS);
      },
    }),
    [at, size, opacity, report],
  );

  const style = useAnimatedStyle(() => {
    const length = Math.max(MIN_THUMB, track.value * size.value);
    return {
      height: length,
      opacity: opacity.value,
      transform: [{ translateY: at.value * Math.max(0, track.value - length) }],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.track, { top, bottom }]}
      onLayout={({ nativeEvent }) => {
        track.value = nativeEvent.layout.height;
      }}
    >
      <Animated.View style={[styles.thumb, style]} />
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  track: { position: "absolute", right: 2, width: 3 },
  thumb: { width: 3, borderRadius: 1.5, backgroundColor: colors.muted },
});
