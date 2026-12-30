/**
 * The parts of a wide window that stand side by side (each chat, the side panel, the chat list, a screen over the
 * chats), as the keyboard sees them: only the one being typed in moves up for it (`useKeyboardRoom`), the others stay.
 * Which one that is: the part whose field has the keyboard, and with no keyboard up the part touched last, so it goes up
 * with the keyboard from its first frame (the field itself is told a few frames after). On the phone's one screen
 * (`alone`) everything follows the keyboard, as it always did.
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect } from "react";
import { Keyboard, type StyleProp, TextInput, View, type ViewStyle } from "react-native";
import {
  makeMutable,
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { isUIRuntime } from "react-native-worklets";
import { SightContext } from "./inView";
import { useKeyboardNow } from "./KeyboardNow";
import { counts, heightHere, PLACE } from "./keyboardRules";
import type { Sight } from "./sight";

/** The part being typed in, by its name. One for the app, as there is one keyboard. */
const typingIn = makeMutable("");

/** How much of the keyboard's height counts for what is inside: 1 for the part being typed in, 0 for the others. */
const LiftContext = createContext<SharedValue<number> | null>(null);

/** The keyboard goes from one part to another while it is up: both glide, in about the keyboard's own time. */
const HANDOVER_MS = 250;
/** Whatever comes over a part has slid over all of it by then. */
const HIDDEN_AFTER_MS = 1_000;
/** A keyboard that goes with what lay over a part is gone by then; a finger may hold both for longer. */
const GONE_WITHIN_MS = 500;
const LOOKS = 20;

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
  const { height } = useKeyboardNow();
  const lift = useSharedValue(alone ? 1 : 0);
  useAnimatedReaction(
    () => (alone || typingIn.value === name ? 1 : 0),
    (to, was) => {
      if (to === was) return;
      lift.value =
        was === null || height.value <= 0 ? to : withTiming(to, { duration: HANDOVER_MS });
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

/** Tells whether the keyboard is this part's, and not that of another part of the window beside it. */
export function useKeyboardHere(): () => boolean {
  const lift = useContext(LiftContext);
  return useCallback(() => lift === null || lift.value > 0, [lift]);
}

/** How the part of the screen that `seen` tells of stands to the keyboard (`PLACE`). */
function usePlace(seen: Sight): SharedValue<number> {
  const place = useSharedValue<number>(seen.now() ? PLACE.front : PLACE.hidden);
  useEffect(() => {
    let inFront = seen.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (!seen.now()) {
        clearTimeout(timer);
        inFront = false;
        place.value = PLACE.covered;
        timer = setTimeout(() => {
          place.value = PLACE.hidden;
        }, HIDDEN_AFTER_MS);
        return;
      }
      if (inFront) return;
      clearTimeout(timer);
      place.value = PLACE.back;
      const theirs = TextInput.State.currentlyFocusedInput();
      let looks = LOOKS;
      const isGone = () => {
        looks--;
        if (
          looks > 0 &&
          Keyboard.isVisible() &&
          TextInput.State.currentlyFocusedInput() === theirs
        ) {
          timer = setTimeout(isGone, GONE_WITHIN_MS);
          return;
        }
        inFront = true;
        place.value = PLACE.front;
      };
      timer = setTimeout(isGone, GONE_WITHIN_MS);
    };
    place.value = inFront ? PLACE.front : PLACE.hidden;
    const stop = seen.subscribe(look);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [seen, place]);
  return place;
}

/**
 * The keyboard's height as it counts here, frame by frame: 0 while another part of the window is being typed in, and only
 * a keyboard of its own where something else is or was in front (`sight`, else the part's it is in; `heightHere`).
 */
export function useKeyboardHeight(sight?: Sight): SharedValue<number> {
  const { height, state } = useKeyboardNow();
  const lift = useContext(LiftContext);
  const within = useContext(SightContext);
  const place = usePlace(sight ?? within);
  /** What it was before, changed in place on the UI thread: nothing is to run again for it. */
  const before = useSharedValue({ height: 0, inFull: true });
  return useDerivedValue(() => {
    const now = height.value * (lift === null ? 1 : lift.value);
    const inFull = counts(place.value, state.value, now, before.value.inFull);
    const here = heightHere(place.value, inFull, now, before.value.height);
    if (isUIRuntime()) {
      before.value.height = here;
      before.value.inFull = inFull;
    }
    return here;
  }, [height, state, lift, place]);
}
