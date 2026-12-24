/**
 * The keyboard, for what sits at the bottom of a screen. Message boxes follow it frame by frame on the UI thread
 * (Reanimated's keyboard height): a box that jumped when the keyboard was announced, or when the ⚡ panel came or went,
 * is what the box-jump detector reported (`boxJumps.ts`; 2026-12-02: "It should be stationary as much as possible and
 * when moving it moves slowly").
 */
import { File, Paths } from "expo-file-system";
import { type ComponentRef, useCallback, useRef } from "react";
import { useWindowDimensions, type View } from "react-native";
import {
  KeyboardState,
  runOnJS,
  type SharedValue,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useKeyboardHeight } from "./KeyboardArea";

/** An iPhone's keyboard with its suggestions bar, until this phone's own has been seen once. */
const KEYBOARD_GUESS = 336;

/**
 * The keyboard's height when it was last all the way up, kept on this phone (`keyboard-height.json` in the app's
 * documents): a panel opened before any keyboard this launch takes its room. With only the guess, the box sat 45 pt
 * higher with ＋ open than with the keyboard on a phone whose keyboard is 291 pt (test iPhone, 2026-12-09).
 */
const keptFile = () => new File(Paths.document, "keyboard-height.json");

function readKept(): number {
  try {
    const file = keptFile();
    if (!file.exists) return KEYBOARD_GUESS;
    const height = JSON.parse(file.textSync());
    return typeof height === "number" && height > 0 ? height : KEYBOARD_GUESS;
  } catch {
    return KEYBOARD_GUESS;
  }
}

let kept = readKept();

function keep(height: number): void {
  if (height === kept) return;
  kept = height;
  try {
    const file = keptFile();
    if (!file.exists) file.create();
    file.write(JSON.stringify(height));
  } catch {
    // Not kept: this launch still has it.
  }
}

/**
 * The room the keyboard takes, frame by frame: `screenStyle` pads a screen's bottom by the keyboard's height as it
 * moves (what `KeyboardAvoidingView` did on its own timing); `homeStyle` pads a box at the bottom by the home
 * indicator's height less what the keyboard already covers, plus `gap`, so the room under the box is always the
 * larger of the two plus `gap`, with no step when the keyboard is announced. `full` is the keyboard's height when it
 * was last all the way up (the ⚡ panel takes as much); `height` is where it is now. A view that does not reach the
 * window's bottom (a panel) gives `below`, the room between its bottom and the window's (`useRoomBelow`): only the part
 * of the keyboard over the view counts, and the home indicator is not under it. In a window with several parts side by
 * side the keyboard counts only in the one being typed in (`KeyboardArea`). `under` is all of that room as it is now, for
 * the box's jump detector.
 */
export function useKeyboardRoom(bottomInset: number, gap: number, below?: SharedValue<number>) {
  const keyboard = useAnimatedKeyboard();
  const height = useKeyboardHeight(keyboard);
  const full = useSharedValue(kept);
  useAnimatedReaction(
    () => (keyboard.state.value === KeyboardState.OPEN ? keyboard.height.value : 0),
    (open) => {
      if (open <= 0 || open === full.value) return;
      full.value = open;
      runOnJS(keep)(open);
    },
  );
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
  return { height, state: keyboard.state, full, screenStyle, homeStyle, under };
}

/**
 * The room between a view's bottom and the window's, measured each time the view is laid out (its padding for the
 * keyboard does not move its frame): give `ref` and `onLayout` to the view, `below` to `useKeyboardRoom`. `guess` is
 * the room until the first measure: guessed 0, the box first sat a home indicator higher and dropped 34 pt when the
 * measure came in (box-jump detector, Workbench in the details panel, 2026-12-02).
 */
export function useRoomBelow(guess = 0) {
  const below = useSharedValue(guess);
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
  const up = useKeyboardHeight(useAnimatedKeyboard());
  const { height } = useWindowDimensions();
  return useAnimatedStyle(() => ({
    maxHeight: up.value > 0 ? (height - up.value) * 0.5 : height * 0.55,
  }));
}
