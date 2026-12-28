/**
 * The keyboard, for what sits at the bottom of a screen. Message boxes follow it frame by frame on the UI thread
 * (Reanimated's keyboard height): a box that jumped when the keyboard was announced, or when the ⚡ panel came or went,
 * is what the box-jump detector reported (`boxJumps.ts`; 2026-12-02: "It should be stationary as much as possible and
 * when moving it moves slowly").
 */
import { type ComponentRef, createContext, useCallback, useContext, useRef } from "react";
import { useWindowDimensions, type View } from "react-native";
import {
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useKeyboardHeight } from "./KeyboardArea";
import { useKeyboardNow } from "./KeyboardNow";
import type { Sight } from "./sight";

/**
 * The room the keyboard takes, frame by frame: `screenStyle` pads a screen's bottom by the keyboard's height as it
 * moves (what `KeyboardAvoidingView` did on its own timing); `homeStyle` pads a box at the bottom by the home
 * indicator's height less what the keyboard already covers, plus `gap`, so the room under the box is always the
 * larger of the two plus `gap`, with no step when the keyboard is announced. `full` is the keyboard's height when it
 * was last all the way up (the ⚡ panel takes as much); `height` is where it is now. A view that does not reach the
 * window's bottom (a panel) gives `below`, the room between its bottom and the window's (`useRoomBelow`): only the part
 * of the keyboard over the view counts, and the home indicator is not under it. In a window with several parts side by
 * side the keyboard counts only in the one being typed in (`KeyboardArea`), and in a part out of sight (`sight`, else the
 * part's it is in) it goes down only. `under` is all of that room as it is now, for the box's jump detector.
 */
export function useKeyboardRoom(
  bottomInset: number,
  gap: number,
  below?: SharedValue<number>,
  sight?: Sight,
) {
  const { full } = useKeyboardNow();
  const height = useKeyboardHeight(sight);
  const screenStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(height.value - (below?.value ?? 0), 0),
  }));
  const homeStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(bottomInset - (below?.value ?? 0) - height.value, 0) + gap,
  }));
  const under = useDerivedValue(() => {
    const over = below?.value ?? 0;
    return Math.max(height.value - over, 0) + Math.max(bottomInset - over - height.value, 0);
  });
  return { height, full, screenStyle, homeStyle, under };
}

/**
 * How much of iOS's bottom margin a message box keeps under itself at rest. The margin (34 pt on a phone) is made for a
 * whole page; a box of its own needs only to clear the home indicator, whose line ends 13 pt up: with the 8 pt every box
 * has under it, it ends 20 pt over the screen's edge (the owner, 2026-12-26: "pushed down a bit more").
 */
export const boxHome = (bottomInset: number): number => Math.min(bottomInset, 12);

/** How high the tabs are that a panel has under what is in it, 0 elsewhere (`useRoomBelow`). */
export const TabsBelowContext = createContext(0);

/**
 * The room between a view's bottom and the window's, measured each time the view is laid out (its padding for the
 * keyboard does not move its frame): give `ref` and `onLayout` to the view, `below` to `useKeyboardRoom`. `guess` is
 * the room until the first measure, beside a panel's tabs: guessed 0, the box first sat a home indicator higher and
 * dropped 34 pt when the measure came in (box-jump detector, Workbench in the details panel, 2026-12-02), and 49 pt,
 * the tabs' height, when the panel opened with the keyboard still up (2026-12-28).
 */
export function useRoomBelow(guess = 0) {
  const below = useSharedValue(guess + useContext(TabsBelowContext));
  const ref = useRef<ComponentRef<typeof View>>(null);
  const { height } = useWindowDimensions();
  const onLayout = useCallback(() => {
    ref.current?.measureInWindow((_x, y, _width, viewHeight) => {
      below.value = Math.max(0, height - (y + viewHeight));
    });
  }, [below, height]);
  return { below, ref, onLayout };
}

/**
 * The tallest a card over the message box may be (omp's questions, a plan), frame by frame: 55% of the screen, or half
 * the room above the keyboard while it is up. A fixed 55% of the screen with the keyboard up ran the card under the top
 * bar and the status bar (live test round 10, 2026-12-11).
 */
export function useCardCap() {
  const up = useKeyboardHeight();
  const { height } = useWindowDimensions();
  return useAnimatedStyle(() => ({
    maxHeight: up.value > 0 ? (height - up.value) * 0.5 : height * 0.55,
  }));
}
