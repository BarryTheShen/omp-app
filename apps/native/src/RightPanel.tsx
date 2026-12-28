/**
 * A panel that slides in from the right edge over the screen, the mirror of the chats list on the left (the chat's
 * details): a swipe left anywhere on the chat pulls it in under the finger (`useRightPanel`'s `openSwipe`), as does its
 * button; a swipe right on it, a tap on the dimmed chat or its ✕ sends it back. It follows the finger on the UI thread
 * and settles open or shut by how far and how fast the swipe went, as the drawer does.
 */
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Pressable, StyleSheet, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useLatest } from "./latest";
import { RIGHT_EDGE, SCROLL_FIRST, SIDE_START } from "./sideSwipe";
import { ShutSwipeContext, sideRule, useSideSwipeScroll, useSwipeTrack } from "./sideSwipeScroll";
import { colors } from "./theme";

/** How far (points) or how fast (points a second) a swipe goes before it opens or shuts the panel. */
const SWIPE_DISTANCE = 0.33;
const SWIPE_SPEED = 500;
const OPEN_MS = 260;
const SHUT_MS = 220;

export interface RightPanelState {
  /** The panel's offset from open: 0 open, its width shut. */
  readonly x: SharedValue<number>;
  readonly width: number;
  /** Set while a finger moves it, so `open` changing then does not animate over the finger. */
  readonly dragging: SharedValue<boolean>;
  /** Set while it stands over the chat: the chats list's swipe waits (`SideSwipeScroll`); null outside the navigator. */
  readonly covered: SharedValue<boolean> | null;
  /** The swipe left on the chat that pulls the panel in. */
  readonly openSwipe: ReturnType<typeof Gesture.Pan>;
  /** Told as the panel comes to stand open or shut. */
  readonly stands: (open: boolean) => void;
  /** Who is told (`RightPanel`). */
  readonly standing: { current: (open: boolean) => void };
}

/**
 * The panel's slide to `to`. A worklet: the swipes' `onEnd` calls it on the UI thread, where a plain function is only
 * a guard that throws ("Tried to synchronously call a Remote Function"), which ended the app at the end of every
 * swipe (test iPhone, 2026-12-02, cycles 1 and 3); the button's path calls it from React and never did.
 */
const settle = (to: number, ms: number, stands: (open: boolean) => void) => {
  "worklet";
  return withTiming(to, { duration: ms, easing: Easing.out(Easing.cubic) }, (there) => {
    if (there === true) runOnJS(stands)(to === 0);
  });
};

/**
 * The panel's place and the chat's swipe. `onOpen` runs as the swipe starts (the panel's content is drawn from then),
 * `onClose` when a swipe ends short of opening it. The swipe is made once per width, so a re-render never hands a
 * running gesture new worklets. Under the chat's transcript it decides as `sideRule` does, alongside the list's scroll.
 * `swipes`: false in a wide window, whose side panel is a column of its own and has no swipe.
 */
export function useRightPanel(
  onOpen: () => void,
  onClose: () => void,
  swipes: boolean,
): RightPanelState {
  const { width: screen } = useWindowDimensions();
  // The whole width on a phone (the chat behind it took 12% and was of no use there); an iPad keeps a side panel.
  const width = Math.min(screen, 520);
  const x = useSharedValue(width);
  const dragging = useSharedValue(false);
  const opened = useLatest(onOpen);
  const closed = useLatest(onClose);
  const standing = useRef<(open: boolean) => void>(() => undefined);
  const stands = useLatest((open: boolean) => standing.current(open));
  // The side swipes' flag that stops the transcript's scroll; null outside the app's navigator (no transcript there).
  const side = useSideSwipeScroll();
  const taken = side?.taken ?? null;
  const covered = side?.covered ?? null;
  // The chats list's swipe, made by the drawer as it rendered above this screen: the two swipes watch the same touch
  // (each takes over only its own way), else whichever saw it first cancelled the other (test iPhone, 2026-12-04).
  const drawerPan = side?.drawerPan.current ?? null;
  const track = useSwipeTrack();
  // (Each callback says that it is a worklet: the plugin finds that out only for those written on a `Gesture` itself, and
  // one that is none has the whole swipe wait for JavaScript, which a reply being written keeps busy.)
  const openSwipe = useMemo(() => {
    const swipe = (
      taken === null
        ? Gesture.Pan().activeOffsetX(-SIDE_START).failOffsetY(SCROLL_FIRST)
        : sideRule(Gesture.Pan(), -1, taken, track)
    )
      // Only a touch that starts at the right edge (`RIGHT_EDGE`) can open the panel.
      .hitSlop({ right: 0, width: RIGHT_EDGE })
      .enabled(swipes)
      .onStart(() => {
        "worklet";
        dragging.value = true;
        if (covered !== null) covered.value = true;
        runOnJS(opened)();
      })
      .onChange((event) => {
        "worklet";
        x.value = Math.min(width, Math.max(0, width + event.translationX));
      })
      .onEnd((event) => {
        "worklet";
        const open = -event.translationX > width * SWIPE_DISTANCE || -event.velocityX > SWIPE_SPEED;
        x.value = settle(open ? 0 : width, open ? OPEN_MS : SHUT_MS, stands);
        dragging.value = false;
        if (covered !== null) covered.value = open;
        if (!open) runOnJS(closed)();
      });
    return drawerPan === null ? swipe : swipe.simultaneousWithExternalGesture(drawerPan);
  }, [width, x, dragging, opened, closed, stands, taken, covered, track, drawerPan, swipes]);
  return { x, width, dragging, covered, openSwipe, stands, standing };
}

export function RightPanel({
  state,
  open,
  onClose,
  onCovers,
  closeLabel,
  children,
}: {
  state: RightPanelState;
  open: boolean;
  onClose: () => void;
  /**
   * Whether nothing is seen of what it lies over: once it stands open over the whole width, until it starts to shut by
   * a finger or by `open`.
   */
  onCovers: (covers: boolean) => void;
  /** What a screen reader says for the dimmed chat behind it. */
  closeLabel: string;
  /** Drawn while the panel is open or being pulled in. */
  children: ReactNode;
}) {
  const { x, width, dragging, covered, stands, standing } = state;
  const { width: screen } = useWindowDimensions();
  // Before the panel is seen to move: what it lay over is drawn in the same go as `open` is let go of.
  useLayoutEffect(() => {
    standing.current = (isOpen) => onCovers(open && isOpen && width >= screen);
    if (!open) onCovers(false);
  }, [open, width, screen, onCovers, standing]);
  useEffect(() => () => onCovers(false), [onCovers]);
  useEffect(() => {
    if (dragging.value) return;
    x.value = settle(open ? 0 : width, open ? OPEN_MS : SHUT_MS, stands);
  }, [open, width, x, dragging, stands]);
  // However it was opened: with a button, a link, or the swipe.
  useEffect(() => {
    if (covered === null || !open) return;
    covered.value = true;
    return () => {
      covered.value = false;
    };
  }, [open, covered]);
  const closed = useLatest(onClose);
  const uncovers = useLatest(() => onCovers(false));
  // Made once per width, as the opening swipe (`useRightPanel`), and judged as that one is, by the touch's whole path: by
  // which of 10 points sideways and 9 up or down came first a quick swipe with a slant was none, as both had passed at the
  // first look at it (a thumb's swipes from the left edge on the owner's phone, three in a second, 2026-12-28).
  const taken = useSharedValue(false);
  const track = useSwipeTrack();
  const shutSwipe = useMemo(
    () =>
      sideRule(Gesture.Pan(), 1, taken, track)
        .onStart(() => {
          "worklet";
          dragging.value = true;
          runOnJS(uncovers)();
        })
        .onChange((event) => {
          "worklet";
          x.value = Math.min(width, Math.max(0, event.translationX));
        })
        .onEnd((event) => {
          "worklet";
          const shut = event.translationX > width * SWIPE_DISTANCE || event.velocityX > SWIPE_SPEED;
          x.value = settle(shut ? width : 0, shut ? SHUT_MS : OPEN_MS, stands);
          dragging.value = false;
          if (covered !== null) covered.value = !shut;
          if (shut) runOnJS(closed)();
        }),
    [width, x, dragging, covered, closed, stands, uncovers, taken, track],
  );
  const shutting = useMemo(() => ({ pan: shutSwipe, taken }), [shutSwipe, taken]);
  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: 1 - x.value / width }));
  return (
    <>
      <Animated.View
        style={[styles.dim, dimStyle]}
        pointerEvents={open ? "auto" : "none"}
        accessibilityElementsHidden={!open}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          onPress={onClose}
        />
      </Animated.View>
      <GestureDetector gesture={shutSwipe}>
        <Animated.View
          style={[styles.panel, { width }, panelStyle]}
          pointerEvents={open ? "auto" : "none"}
          accessibilityViewIsModal={open}
        >
          {open ? (
            <ShutSwipeContext.Provider value={shutting}>{children}</ShutSwipeContext.Provider>
          ) : null}
        </Animated.View>
      </GestureDetector>
    </>
  );
}

const styles = StyleSheet.create({
  dim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.45)" },
  panel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    backgroundColor: colors.background,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.border,
  },
});
