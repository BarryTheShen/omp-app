/**
 * The side swipes on the chat (the chats list from the left, the details panel from the right) and the transcript's
 * scroll, run together: the swipes watch the whole touch while the list scrolls, decide by `sideStep`, and once one
 * takes over, `taken` turns the list's scrolling off until the finger lifts. Without this the list's scroll, once
 * begun, owned the touch: a thumb whose first points went a little up or down could not swipe any more, however far
 * sideways it went (2026-12-03).
 *
 * Three gestures watch the same touch, each linked to the others: the transcript's scroll gesture (`Gesture.Native`,
 * made in `TranscriptScroll`) names both swipes, and the panel's swipe names the drawer's (`useRightPanel`). Unlinked,
 * whichever began first cancelled the rest: the scroll ended a swipe that curled at its start, and the two swipes ended
 * each other (test iPhone, 2026-12-04). Each swipe takes over only its own way, so they never both start.
 */
import {
  type ComponentProps,
  createContext,
  forwardRef,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useMemo,
  useRef,
} from "react";
import { ScrollView, type ScrollViewInstance, type ScrollViewProps } from "react-native";
import { Gesture, GestureDetector, type LegacyPanGesture } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  makeMutable,
  measure,
  type SharedValue,
  useAnimatedProps,
  useAnimatedRef,
  useSharedValue,
} from "react-native-reanimated";
import { useKeyboardHeight } from "./KeyboardArea";
import { BoxEdgeContext, useTextPull } from "./keyboardPull";
import { noTrack, type SwipeTrack, sideStep, trackFrom } from "./sideSwipe";

export interface SideSwipeScroll {
  /** A side swipe took the touch: the transcript does not scroll until the finger lifts. */
  readonly taken: SharedValue<boolean>;
  /**
   * The details panel stands over the chat: a swipe right shuts it, and the chats list's waits. Let go of as that swipe
   * ends: it was the drawer's `swipeEnabled` once, which came back only when all was drawn again, and a quick second
   * swipe fell into that gap (owner's phone, 2026-12-28: three swipes from the panel to the list).
   */
  readonly covered: SharedValue<boolean>;
  /** A row of the open chats list has the touch (`SwipeRow`): the swipe that shuts the list waits. */
  readonly held: SharedValue<boolean>;
  /**
   * The chats drawer's pan, as the drawer made it (`configureGestureHandler` keeps it here while the drawer renders,
   * before the transcript below it does), and a key that changes with it, so the transcript renders again then.
   */
  readonly drawerPan: RefObject<LegacyPanGesture | undefined>;
  readonly drawerVersion: string;
}

const SideSwipeContext = createContext<SideSwipeScroll | null>(null);

/** The details panel's opening swipe, for the transcript's scroll to run alongside (`ChatScreen` gives it). */
export const PanelSwipeContext = createContext<LegacyPanGesture | null>(null);

/** Made once where both the swipes and the transcript are below (`Navigator`); `drawerVersion` as the drawer's pan changes. */
export function useSideSwipeScrollState(drawerVersion: string): SideSwipeScroll {
  const taken = useSharedValue(false);
  const covered = useSharedValue(false);
  const held = useSharedValue(false);
  const drawerPan = useRef<LegacyPanGesture | undefined>(undefined);
  return useMemo(
    () => ({ taken, covered, held, drawerPan, drawerVersion }),
    [taken, covered, held, drawerVersion],
  );
}

export function SideSwipeProvider({
  value,
  children,
}: {
  readonly value: SideSwipeScroll;
  readonly children: ReactNode;
}): ReactNode {
  return <SideSwipeContext.Provider value={value}>{children}</SideSwipeContext.Provider>;
}

export function useSideSwipeScroll(): SideSwipeScroll | null {
  return useContext(SideSwipeContext);
}

/**
 * The touch went down on a ```widget (`FigureView` sets it): the side swipes leave it to the widget, whose drags (a
 * slider, a 3D view turned by a finger) went right and opened the chats list instead (test iPhone, 2026-12-10). One for
 * the app: a touch is on one widget at most. The widget clears it as the finger lifts, and the swipes at the end of every
 * touch they see, so a widget touch the scroll cancelled midway still keeps the drawer out until it lifts.
 */
export const widgetTouch: SharedValue<boolean> = makeMutable(false);

/**
 * `pan` as a side swipe the `way` it goes (1 right, -1 left): it starts only when `sideStep` says so. Its own fail limits
 * are lifted: the decision is `sideStep`'s. `track` keeps the touch's path (one per swipe); `taken` is set while it has
 * the touch, for the scroll that runs alongside to stop; while `waits` holds the touch is not its own; `soon` as in
 * `sideStep`.
 *
 * Its callbacks are worklets, and so must be those a caller adds (`"worklet"` written in each: the plugin finds it out
 * only for a callback set on a `Gesture` itself). A gesture with a callback that is not runs on JavaScript as a whole: it
 * waits while a reply is being written, and `GestureDetector` draws it in another wrapper than a worklet one. The
 * drawer's pan is made again as it opens and shuts, so a pair of both kinds changed the wrapper each time, and everything
 * under the drawer mounted again: a screen the drawer opened (Dashboard, Settings) was gone as it shut (owner's phone,
 * 2026-12-04).
 */
const say = (...what: unknown[]) =>
  (globalThis as { zz?: (...what: unknown[]) => void }).zz?.("swipe", ...what);
export function sideRule<G extends LegacyPanGesture>(
  pan: G,
  way: 1 | -1,
  {
    track,
    taken,
    waits,
    soon,
  }: {
    readonly track: SharedValue<SwipeTrack>;
    readonly taken?: SharedValue<boolean>;
    readonly waits?: SharedValue<boolean>;
    readonly soon?: number;
  },
): G {
  const ended = () => {
    "worklet";
    runOnJS(say)(way * (soon ?? 20), "ended");
    if (taken !== undefined) taken.value = false;
    widgetTouch.value = false;
    track.value = noTrack();
  };
  return pan
    .manualActivation(true)
    .failOffsetX([-100_000, 100_000])
    .failOffsetY([-100_000, 100_000])
    .onTouchesDown((event, manager) => {
      "worklet";
      if (waits?.value) return manager.fail();
      const touch = event.allTouches[0];
      if (touch !== undefined) track.value = trackFrom(touch.absoluteX, touch.absoluteY);
      runOnJS(say)(way * (soon ?? 20), "down", Math.round(touch?.absoluteX ?? -1), Math.round(touch?.absoluteY ?? -1));
    })
    .onTouchesMove((event, manager) => {
      "worklet";
      const touch = event.allTouches[0];
      // (The touch-down does not always reach a side swipe.)
      if (waits?.value) return;
      if (touch === undefined || event.allTouches.length > 1 || widgetTouch.value) return;
      const step = sideStep(track.value, touch.absoluteX, touch.absoluteY, way, soon);
      track.value = step.track;
      runOnJS(say)(way * (soon ?? 20), "at", Math.round(touch.absoluteX), Math.round(touch.absoluteY), step.takeOver ? "TAKES" : "");
      if (step.takeOver) {
        if (taken !== undefined) taken.value = true;
        manager.activate();
      }
    })
    .onFinalize((event, done) => {
      "worklet";
      runOnJS(say)(way * (soon ?? 20), "final", event.state, done ? "done" : "not done", Math.round(event.translationX), Math.round(event.velocityX));
    })
    .onTouchesUp(ended)
    .onTouchesCancelled(ended) as G;
}

/** A track for `sideRule`, kept on the UI thread. */
export function useSwipeTrack(): SharedValue<SwipeTrack> {
  return useSharedValue(noTrack());
}

/** The props of a scroll view that runs alongside a side swipe: it does not scroll while that one has the touch (`taken`). */
function useStopsWhile(taken: SharedValue<boolean> | undefined, enabled = true) {
  return useAnimatedProps(() => ({ scrollEnabled: enabled && !(taken?.value ?? false) }));
}

/**
 * The transcript's scroll view (FlashList's `renderScrollComponent`): its scroll runs alongside the side swipes, and
 * stops while one holds the touch. Its text pulled down onto the message box closes the keyboard (`keyboardPull.ts`).
 */
export const TranscriptScroll = forwardRef<ScrollView, ScrollViewProps>(
  function TranscriptScroll(props, ref) {
    const side = useSideSwipeScroll();
    const panelPan = useContext(PanelSwipeContext);
    const drawerPan = side?.drawerPan.current;
    const boxEdge = useContext(BoxEdgeContext);
    const edge = useCallback(() => {
      "worklet";
      return boxEdge?.value ?? 0;
    }, [boxEdge]);
    const closing = useTextPull(edge);
    const scroll = useMemo(
      () =>
        closing(
          Gesture.Native().simultaneousWithExternalGesture(
            ...[drawerPan, panelPan].filter((pan) => pan != null),
          ),
        ),
      [drawerPan, panelPan, closing],
    );
    const animatedProps = useStopsWhile(side?.taken, props.scrollEnabled);
    return (
      <GestureDetector gesture={scroll}>
        <Animated.ScrollView {...props} ref={ref as never} animatedProps={animatedProps} />
      </GestureDetector>
    );
  },
);

/**
 * The swipe that shuts what something stands in: the details panel (`RightPanel` gives it) or the open chats list
 * (`ListShutSwipe`); null in neither. What takes a touch in there names it as one to run beside. Until its rule has
 * decided, such a swipe holds the touch (iOS counts it as begun after 5 or 10 points, any way it goes), and nothing it
 * is not linked with starts: a chat's row did not open by a slow swipe, nor the list shut by a quick one over a row
 * (simulator, 2026-12-28).
 */
export const ShutSwipeContext = createContext<{
  readonly pan: LegacyPanGesture | RefObject<LegacyPanGesture | undefined>;
  /** It has the touch: the list under it stops scrolling. */
  readonly taken: SharedValue<boolean>;
  /** A row in there has the touch (`SwipeRow`): it waits. */
  readonly held: SharedValue<boolean>;
} | null>(null);

/** Around the chats list where a swipe shuts it: its rows and its scroll run beside that swipe, as the panel's do. */
export function ListShutSwipe({ children }: { readonly children: ReactNode }): ReactNode {
  const side = useSideSwipeScroll();
  // The drawer's pan is made again as it opens and shuts, and keeps its place: named by the place, nothing is drawn anew.
  const [pan, taken, held] = [side?.drawerPan, side?.taken, side?.held];
  const shut = useMemo(
    () => (pan === undefined || !taken || !held ? null : { pan, taken, held }),
    [pan, taken, held],
  );
  return <ShutSwipeContext.Provider value={shut}>{children}</ShutSwipeContext.Provider>;
}

/**
 * A scroll view that ends at a message box, a thread's or a question's (FlashList's `renderScrollComponent`, too): its
 * text pulled down onto the box closes the keyboard (`keyboardPull.ts`).
 */
export const OverBoxScroll = forwardRef<ScrollView, ScrollViewProps>(
  function OverBoxScroll(props, ref) {
    const shut = useContext(ShutSwipeContext);
    const keyboard = useKeyboardHeight();
    const view = useAnimatedRef<Animated.ScrollView>();
    const edge = useCallback(() => {
      "worklet";
      const place = keyboard.value > 0 ? measure(view) : null;
      return place === null ? 0 : place.pageY + place.height;
    }, [keyboard, view]);
    const closing = useTextPull(edge);
    const scroll = useMemo(
      () =>
        closing(
          Gesture.Native().simultaneousWithExternalGesture(...(shut === null ? [] : [shut.pan])),
        ),
      [shut, closing],
    );
    const animatedProps = useStopsWhile(shut?.taken, props.scrollEnabled);
    const keep = useCallback(
      (shown: Animated.ScrollView | null) => {
        view(shown);
        const outer = shown as unknown as ScrollView | null;
        if (typeof ref === "function") ref(outer);
        else if (ref !== null) ref.current = outer;
      },
      [view, ref],
    );
    return (
      <GestureDetector gesture={scroll}>
        <Animated.ScrollView {...props} ref={keep} animatedProps={animatedProps} />
      </GestureDetector>
    );
  },
);

/**
 * A list of the details panel, or the chats list (FlashList's `renderScrollComponent`, too): its scroll runs alongside
 * the swipe that shuts the two and stops while that one has the touch, as the chat's does. Alone, it took a thumb's
 * swipe that began a little steep, and the panel stayed. Anywhere else it is a plain scroll view.
 */
export const PanelScroll = forwardRef<ScrollViewInstance, ScrollViewProps>(
  function PanelScroll(props, ref) {
    const shut = useContext(ShutSwipeContext);
    const scroll = useMemo(
      () => (shut === null ? null : Gesture.Native().simultaneousWithExternalGesture(shut.pan)),
      [shut],
    );
    const animatedProps = useStopsWhile(shut?.taken, props.scrollEnabled);
    if (scroll === null) return <ScrollView {...props} ref={ref} />;
    return (
      <GestureDetector gesture={scroll}>
        <Animated.ScrollView {...props} ref={ref as never} animatedProps={animatedProps} />
      </GestureDetector>
    );
  },
);

/**
 * A row that scrolls sideways (the newest photos, a message's chips). In a panel that a swipe right shuts, its own
 * scrolling goes first: back through the photos in the details panel's Workbench shut the panel instead.
 */
export function SidewaysScroll(props: ComponentProps<typeof ScrollView>): ReactNode {
  const shut = useContext(ShutSwipeContext);
  const scroll = useMemo(
    () => (shut === null ? null : Gesture.Native().blocksExternalGesture(shut.pan)),
    [shut],
  );
  const view = <ScrollView {...props} horizontal />;
  return scroll === null ? view : <GestureDetector gesture={scroll}>{view}</GestureDetector>;
}
