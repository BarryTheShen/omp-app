/**
 * The keyboard, for what sits at the bottom of a screen. Message boxes follow it frame by frame on the UI thread
 * (Reanimated's keyboard height): a box that jumped when the keyboard was announced, or when the ⚡ panel came or went,
 * is what the box-jump detector reported (`boxJumps.ts`; 2026-12-02: "It should be stationary as much as possible and
 * when moving it moves slowly").
 */
import {
  KeyboardState,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

/** An iPhone's keyboard with its suggestions bar, until this phone's own has been seen. */
const KEYBOARD_GUESS = 336;

/**
 * The room the keyboard takes, frame by frame: `screenStyle` pads a screen's bottom by the keyboard's height as it
 * moves (what `KeyboardAvoidingView` did on its own timing); `homeStyle` pads a box at the bottom by the home
 * indicator's height less what the keyboard already covers, plus `gap`, so the room under the box is always the
 * larger of the two plus `gap`, with no step when the keyboard is announced. `full` is the keyboard's height when it
 * was last all the way up (the ⚡ panel takes as much); `height` is where it is now.
 */
export function useKeyboardRoom(bottomInset: number, gap: number) {
  const keyboard = useAnimatedKeyboard();
  const full = useSharedValue(KEYBOARD_GUESS);
  useAnimatedReaction(
    () => (keyboard.state.value === KeyboardState.OPEN ? keyboard.height.value : 0),
    (open) => {
      if (open > 0) full.value = open;
    },
  );
  const screenStyle = useAnimatedStyle(() => ({ paddingBottom: keyboard.height.value }));
  const homeStyle = useAnimatedStyle(() => ({
    paddingBottom: Math.max(bottomInset - keyboard.height.value, 0) + gap,
  }));
  return { height: keyboard.height, state: keyboard.state, full, screenStyle, homeStyle };
}
