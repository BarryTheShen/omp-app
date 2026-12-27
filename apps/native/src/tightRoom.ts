/** Whether the keyboard is up, and whether little is left of a chat: that, or a panel of the message box in its place. */
import { createContext, useContext, useEffect, useState } from "react";
import { Keyboard, useWindowDimensions } from "react-native";

/** Whether a panel (⚡, ＋, the voice display) stands in the keyboard's place; the message box says so. */
export const InKeyboardsPlace = createContext(false);

/** A window at least this tall has room for everything over the box beside the keyboard (an iPad held upright). */
const TALL = 1000;
/** A keyboard lower than this is only the bar that goes with one of keys. */
const KEYBOARD = 150;
/**
 * How long after the keyboard starts to move: the text over the box is on its way with it by then, faster than what
 * folds there, so it only slows down for a moment. At once, it first went a line and a half the other way.
 */
const ON_ITS_WAY_MS = 80;

/** Whether a keyboard is up, told `after` it starts to come or to go. */
export function useKeyboardUp(after = 0): boolean {
  const [up, setUp] = useState(() => (Keyboard.metrics()?.height ?? 0) > KEYBOARD);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const goes = (now: boolean) => {
      clearTimeout(timer);
      timer = setTimeout(() => setUp(now), after);
    };
    const watches = [
      Keyboard.addListener("keyboardWillShow", ({ endCoordinates }) =>
        goes(endCoordinates.height > KEYBOARD),
      ),
      Keyboard.addListener("keyboardWillHide", () => goes(false)),
    ];
    return () => {
      clearTimeout(timer);
      for (const watch of watches) watch.remove();
    };
  }, [after]);
  return up;
}

export function useTightRoom(): boolean {
  const panel = useContext(InKeyboardsPlace);
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardUp(ON_ITS_WAY_MS);
  return height < TALL && (keyboard || panel);
}
