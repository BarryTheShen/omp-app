/**
 * The parts of a wide window that stand side by side (each chat, the side panel, the chat list, a screen over the
 * chats), as the keyboard sees them: only the one being typed in moves up for it (`useKeyboardRoom`), the others stay.
 * Which one that is: the part whose field has the keyboard, and with no keyboard up the part touched last, so it goes up
 * with the keyboard from its first frame (the field itself is told a few frames after). On the phone's one screen
 * (`alone`) everything follows the keyboard, as it always did.
 */
import { createContext, type ReactNode, useContext } from "react";
import { Keyboard, type StyleProp, View, type ViewStyle } from "react-native";
import {
  makeMutable,
  type SharedValue,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

/** The part being typed in, by its name. One for the app, as there is one keyboard. */
const typingIn = makeMutable("");

/** How much of the keyboard's height counts for what is inside: 1 for the part being typed in, 0 for the others. */
const LiftContext = createContext<SharedValue<number> | null>(null);

/** The keyboard goes from one part to another while it is up: both glide, in about the keyboard's own time. */
const HANDOVER_MS = 250;

export function KeyboardArea({
  name,
  alone,
  onTouch,
  style,
  hidden = false,
  children,
}: {
  readonly name: string;
  /** The only part of the window: it follows the keyboard whoever types. */
  readonly alone: boolean;
  /** A finger went down on it (nothing is taken from the touch). */
  readonly onTouch?: () => void;
  readonly style?: StyleProp<ViewStyle>;
  /** Kept, but not on the screen: nothing in it can be touched or read out. */
  readonly hidden?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const keyboard = useAnimatedKeyboard();
  const lift = useSharedValue(alone ? 1 : 0);
  useAnimatedReaction(
    () => (alone || typingIn.value === name ? 1 : 0),
    (to, was) => {
      if (to === was) return;
      lift.value =
        was === null || keyboard.height.value <= 0 ? to : withTiming(to, { duration: HANDOVER_MS });
    },
    [alone, name],
  );
  return (
    <View
      style={style}
      pointerEvents={hidden ? "none" : "auto"}
      accessibilityElementsHidden={hidden}
      onTouchStart={() => {
        if (!Keyboard.isVisible()) typingIn.value = name;
        onTouch?.();
      }}
      onFocus={() => {
        typingIn.value = name;
      }}
    >
      <LiftContext.Provider value={alone ? null : lift}>{children}</LiftContext.Provider>
    </View>
  );
}

/** The keyboard's height as it counts here, frame by frame: 0 while another part of the window is being typed in. */
export function useKeyboardHeight(
  keyboard: ReturnType<typeof useAnimatedKeyboard>,
): SharedValue<number> {
  const lift = useContext(LiftContext);
  const lifted = useDerivedValue(
    () => keyboard.height.value * (lift === null ? 1 : lift.value),
    [lift],
  );
  return lift === null ? keyboard.height : lifted;
}
