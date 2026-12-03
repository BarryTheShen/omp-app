/**
 * A list row that a swipe to the left opens on its actions, as iOS's lists do; a swipe back, a tap on the row, or one
 * of the actions shuts it. Built on the same pan rules as the side swipes (`sideSwipe.ts`): it starts after
 * `SIDE_START` to the left and gives the touch up as soon as it is a scroll, or (while shut) a move to the right, so
 * a slanted swipe that belongs to the list or to the panel the list sits in reaches them. ReanimatedSwipeable's pan,
 * still undecided, held such a touch until the list's own scrolling took it: the right panel would not swipe shut
 * from a Workbench row (test iPhone, 2026-12-03).
 */
import * as Haptics from "expo-haptics";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { SCROLL_FIRST, SIDE_START } from "./sideSwipe";

/** How fast (points a second) a swipe to the left opens the row however short it is. */
const FLING = 500;
const SLIDE_MS = 180;

export function SwipeRow({
  actions,
  faceStyle,
  children,
}: {
  /** The buttons behind the row, at its right; each gets `shut` to call before it acts. */
  actions: (shut: () => void) => ReactNode;
  /** The row's own layer: opaque, so the actions never show through a shut row. */
  faceStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const room = useSharedValue(0);
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const opened = useCallback((now: boolean): void => {
    setOpen(now);
    if (now) void Haptics.selectionAsync();
  }, []);
  const shut = useCallback((): void => {
    x.value = withTiming(0, { duration: SLIDE_MS });
    setOpen(false);
  }, [x]);
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .failOffsetY(SCROLL_FIRST)
      .onStart(() => {
        start.value = x.value;
      })
      .onChange((event) => {
        x.value = Math.min(0, Math.max(-room.value, start.value + event.translationX));
      })
      .onEnd((event) => {
        const opening = x.value < -room.value / 2 || event.velocityX < -FLING;
        x.value = withTiming(opening ? -room.value : 0, { duration: SLIDE_MS });
        runOnJS(opened)(opening);
      });
    // Shut, only a move to the left is the row's: one to the right goes to the panel's swipe.
    if (open) pan.activeOffsetX([-SIDE_START, SIDE_START]);
    else pan.activeOffsetX(-SIDE_START).failOffsetX(SIDE_START);
    // Open, a tap on the row shuts it rather than acting on the row.
    const tap = Gesture.Tap()
      .enabled(open)
      .onEnd((_event, done) => {
        if (done) runOnJS(shut)();
      });
    return Gesture.Race(pan, tap);
  }, [open, room, x, start, opened, shut]);
  const faceMoved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View style={styles.row}>
      <View
        style={styles.actions}
        onLayout={(event) => {
          room.value = event.nativeEvent.layout.width;
        }}
      >
        {actions(shut)}
      </View>
      <GestureDetector gesture={gesture}>
        <Animated.View style={[faceStyle, faceMoved]} pointerEvents={open ? "box-only" : "auto"}>
          {children}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { overflow: "hidden" },
  actions: { position: "absolute", top: 0, bottom: 0, right: 0, flexDirection: "row" },
});
