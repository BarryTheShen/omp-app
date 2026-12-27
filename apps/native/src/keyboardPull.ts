/**
 * The keyboard taken down by a pull. iOS's own way (`keyboardDismissMode="interactive"`) begins at the keyboard's upper
 * edge, with the whole message box between it and the text: a thumb that pulled the text down let go over the box, and
 * the keyboard stayed (the owner, 2026-12-27: "I can't really close keyboard easily"). Here it goes as the finger
 * reaches the box, as in Apple's Messages, and with a swipe down over the box's own keys.
 */
import { createContext, useCallback, useState } from "react";
import { Keyboard, PanResponder, type PanResponderInstance } from "react-native";
import type { Gesture } from "react-native-gesture-handler";
import { runOnJS, type SharedValue, useSharedValue } from "react-native-reanimated";
import { pulledDown, pulledOnto } from "./keyboardRules";

/** Where the message box that floats over a chat's text begins in the window while a keyboard is up, 0 with none. */
export const BoxEdgeContext = createContext<SharedValue<number> | null>(null);

type ScrollGesture = ReturnType<typeof Gesture.Native>;

const closeKeyboard = () => Keyboard.dismiss();

/**
 * Makes a scroll view's own gesture close the keyboard as its finger pulls the text onto the box, which begins at
 * `edge()` in the window (a worklet; 0 while no keyboard is up). The gesture hears the finger all the way: as a view
 * begins to scroll, the touch is over for React Native's handlers, and they never saw it reach the box (simulator,
 * 2026-12-27, in a chat and in a thread).
 */
export function useTextPull(edge: () => number): (scroll: ScrollGesture) => ScrollGesture {
  /** Where the finger came down; below 0 once it closed the keyboard. */
  const from = useSharedValue(-1);
  return useCallback(
    (scroll) =>
      scroll
        .onTouchesDown((event) => {
          "worklet";
          from.value = event.allTouches[0]?.absoluteY ?? -1;
        })
        .onTouchesMove((event) => {
          "worklet";
          const at = event.allTouches[0]?.absoluteY ?? 0;
          if (from.value < 0 || at <= from.value) return;
          const box = edge();
          if (box <= 0 || !pulledOnto(box, from.value, at)) return;
          from.value = -1;
          runOnJS(closeKeyboard)();
        }),
    [from, edge],
  );
}

/** For the box's row of keys: a swipe down that begins on a key takes the touch from it, so nothing is pressed. */
export function useKeysPull(): PanResponderInstance["panHandlers"] {
  const [pan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, { dx, dy }) =>
        Keyboard.isVisible() && pulledDown(dx, dy),
      onPanResponderGrant: () => Keyboard.dismiss(),
    }),
  );
  return pan.panHandlers;
}
