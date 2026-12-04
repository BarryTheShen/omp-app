/**
 * A list row that a swipe opens on its actions, as iOS's lists do; a swipe back, a tap on the row, or one of the
 * actions shuts it. The actions sit at the row's right and a swipe to the left opens it, or (`side` "left") at its left
 * and a swipe to the right: the chats list in the drawer shuts with a swipe to the left, so its rows open the other way
 * (owner's phone, 2026-12-04). Built on the same pan rules as the side swipes (`sideSwipe.ts`): it starts after
 * `SIDE_START` the row's way and gives the touch up as soon as it is a scroll, or (while shut) a move the other way, so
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

/** How fast (points a second) a swipe the row's way opens it however short it is. */
const FLING = 500;
const SLIDE_MS = 180;

export function SwipeRow({
  actions,
  side = "right",
  faceStyle,
  children,
}: {
  /** The buttons behind the row; each gets `shut` to call before it acts. */
  actions: (shut: () => void) => ReactNode;
  /** Where the buttons sit: at the right (a swipe to the left opens the row) or at the left (a swipe to the right). */
  side?: "left" | "right";
  /** The row's own layer: opaque, so the actions never show through a shut row. */
  faceStyle?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  // The way the row's face moves to open: -1 to the left, 1 to the right.
  const way = side === "left" ? 1 : -1;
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
        const moved = start.value + event.translationX;
        x.value =
          way === 1
            ? Math.max(0, Math.min(room.value, moved))
            : Math.min(0, Math.max(-room.value, moved));
      })
      .onEnd((event) => {
        const opening = x.value * way > room.value / 2 || event.velocityX * way > FLING;
        x.value = withTiming(opening ? room.value * way : 0, { duration: SLIDE_MS });
        runOnJS(opened)(opening);
      });
    // Shut, only a move the row's way is the row's: one the other way goes to the list's or the panel's swipe.
    if (open) pan.activeOffsetX([-SIDE_START, SIDE_START]);
    else if (way === 1) pan.activeOffsetX(SIDE_START).failOffsetX(-SIDE_START);
    else pan.activeOffsetX(-SIDE_START).failOffsetX(SIDE_START);
    // Open, a tap on the row shuts it rather than acting on the row.
    const tap = Gesture.Tap()
      .enabled(open)
      .onEnd((_event, done) => {
        if (done) runOnJS(shut)();
      });
    return Gesture.Race(pan, tap);
  }, [open, room, x, start, opened, shut, way]);
  const faceMoved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View style={styles.row}>
      <View
        style={[styles.actions, way === 1 ? styles.atLeft : styles.atRight]}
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
  actions: { position: "absolute", top: 0, bottom: 0, flexDirection: "row" },
  atLeft: { left: 0 },
  atRight: { right: 0 },
});
