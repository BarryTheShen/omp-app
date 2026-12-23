/**
 * The lines between a wide window's columns, dragged to share the width: between two chats, and at the side panel's edge.
 * A line is taken anywhere within 22 pt of it; a touch there that goes up or down, or only taps, is still what is under it
 * (the chat's scroll, its rows). The line follows the finger, and the columns take their new widths once it is let go: laid
 * out anew at every frame, two chats' lists stutter.
 */
import { type ReactNode, useCallback, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { colors } from "./theme";

export interface ColumnLine {
  readonly id: string;
  /** What a screen reader says for it. */
  readonly label: string;
  /** Where it is, and how far it goes to each side, from the window's left edge. */
  readonly x: number;
  readonly least: number;
  readonly most: number;
}

/** A line is taken this far from it, to either side: 44 pt in all. */
const REACH = 22;
/** How far one step of a screen reader's adjusting moves a line. */
const STEP = 40;

const within = (line: ColumnLine, x: number): number => {
  "worklet";
  return Math.max(line.least, Math.min(line.most, x));
};

export function ColumnLines({
  lines,
  onMoved,
  children,
}: {
  /** None on a phone. */
  readonly lines: readonly ColumnLine[];
  /** The line `id` was let go `by` points from where it was. */
  readonly onMoved: (id: string, by: number) => void;
  /** The columns. */
  readonly children: ReactNode;
}): ReactNode {
  const latest = useRef(onMoved);
  latest.current = onMoved;
  const moved = useCallback((id: string, by: number) => {
    if (by !== 0) latest.current(id, by);
  }, []);
  /** The line under the finger, by its place in `lines`; -1 with none. */
  const taken = useSharedValue(-1);
  const at = useSharedValue(0);
  /** Where the finger went down: the gesture's own translation starts only once it is a drag, some 15 pt later. */
  const from = useSharedValue(0);
  const dragging = useSharedValue(false);
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(lines.length > 0)
        .maxPointers(1)
        .activeOffsetX([-4, 4])
        .failOffsetY([-12, 12])
        .onTouchesDown((event, manager) => {
          "worklet";
          const touch = event.allTouches[0];
          const near =
            touch === undefined
              ? -1
              : lines.findIndex((line) => Math.abs(line.x - touch.x) <= REACH);
          if (near < 0) {
            manager.fail();
            return;
          }
          at.value = lines[near]?.x ?? 0;
          from.value = touch?.x ?? 0;
          taken.value = near;
        })
        .onStart(() => {
          "worklet";
          dragging.value = true;
        })
        .onUpdate((event) => {
          "worklet";
          const line = lines[taken.value];
          if (line !== undefined) at.value = within(line, line.x + event.x - from.value);
        })
        .onEnd(() => {
          "worklet";
          const line = lines[taken.value];
          if (line !== undefined) runOnJS(moved)(line.id, Math.round(at.value - line.x));
        })
        .onFinalize(() => {
          "worklet";
          dragging.value = false;
        }),
    [lines, moved, at, from, taken, dragging],
  );
  const barStyle = useAnimatedStyle(() => ({
    opacity: dragging.value ? 1 : 0,
    transform: [{ translateX: at.value - BAR / 2 }],
  }));
  return (
    <GestureDetector gesture={gesture}>
      <View style={styles.columns}>
        {children}
        {lines.map((line) => (
          <View
            key={line.id}
            pointerEvents="none"
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={line.label}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={({ nativeEvent }) => {
              const by = nativeEvent.actionName === "increment" ? STEP : -STEP;
              moved(line.id, Math.round(within(line, line.x + by) - line.x));
            }}
            style={[styles.line, { left: line.x - GRIP / 2 }]}
          >
            <View style={styles.hair} />
            <View style={styles.grip} />
          </View>
        ))}
        {lines.length === 0 ? null : (
          <Animated.View pointerEvents="none" style={[styles.bar, barStyle]} />
        )}
      </View>
    </GestureDetector>
  );
}

/** The widths of the grip in a line's middle, and of the line under the finger. */
const GRIP = 5;
const BAR = 3;

const styles = StyleSheet.create({
  columns: { flex: 1, flexDirection: "row" },
  line: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: GRIP,
    alignItems: "center",
    justifyContent: "center",
  },
  hair: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
  },
  grip: {
    width: GRIP,
    height: 40,
    borderRadius: GRIP / 2,
    backgroundColor: colors.muted,
    opacity: 0.6,
  },
  bar: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    width: BAR,
    backgroundColor: colors.accent,
  },
});
