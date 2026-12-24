/**
 * Where the keyboard is, followed once for the whole app, frame by frame on the UI thread. Each part that moves with it
 * followed it by itself before, from 0 on: a chat or a thread opened while the keyboard was up stood behind it until the
 * keyboard moved again.
 */
import { File, Paths } from "expo-file-system";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { Keyboard } from "react-native";
import {
  KeyboardState,
  runOnJS,
  type SharedValue,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { isUIRuntime } from "react-native-worklets";
import { saysNothing, trueHeight } from "./keyboardRules";

/** An iPhone's keyboard with its suggestions bar, until this phone's own has been seen once. */
const KEYBOARD_GUESS = 336;
/** A keyboard said to be up without a height for this long is one. */
const STAYS_MS = 300;
/** After what was held over the keyboard's place goes: how long the keyboard has to come back. */
const BACK_WITHIN_MS = 600;
const DOWN_MS = 250;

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

export interface KeyboardNow {
  /** The room it takes from the window's bottom, its place kept for it while a menu stands there included. */
  readonly height: SharedValue<number>;
  readonly state: SharedValue<number>;
  /** Its height when it was last all the way up. */
  readonly full: SharedValue<number>;
  /**
   * Keeps the keyboard's place while something else is over the app that makes iOS put it away and bring it back (a menu,
   * a sheet); returns what lets it go, false when no keyboard was up.
   */
  readonly hold: () => (() => void) | false;
}
const KeyboardContext = createContext<KeyboardNow | null>(null);

export function useKeyboardNow(): KeyboardNow {
  const keyboard = useContext(KeyboardContext);
  if (keyboard === null) throw new Error("This part of the app is outside KeyboardFollowed.");
  return keyboard;
}

export function KeyboardFollowed({ children }: { children: ReactNode }): ReactNode {
  const said = useAnimatedKeyboard();
  const full = useSharedValue(kept);
  /** 1 once a keyboard without a height has been one for `STAYS_MS`. */
  const stays = useSharedValue(0);
  const held = useSharedValue(0);
  /** The height before, changed in place on the UI thread: only `height` reads it, and nothing is to run again for it. */
  const before = useSharedValue({ height: 0 });
  const height = useDerivedValue(() => {
    const now = trueHeight(
      said.state.value,
      said.height.value,
      before.value.height,
      stays.value === 1,
    );
    if (isUIRuntime()) before.value.height = now;
    return Math.max(now, held.value);
  });
  useAnimatedReaction(
    () => saysNothing(said.state.value, said.height.value),
    (nothing, was) => {
      if (nothing === was) return;
      stays.value = nothing ? withDelay(STAYS_MS, withTiming(1, { duration: 0 })) : 0;
    },
  );
  useAnimatedReaction(
    () => (said.state.value === KeyboardState.OPEN ? said.height.value : 0),
    (open) => {
      if (open <= 0 || open === full.value) return;
      full.value = open;
      runOnJS(keep)(open);
    },
  );

  const holds = useRef(0);
  const lettingGo = useRef<(() => void) | null>(null);
  const hold = useCallback((): (() => void) | false => {
    if (holds.current === 0 && lettingGo.current === null && !Keyboard.isVisible()) return false;
    lettingGo.current?.();
    holds.current++;
    held.value = kept;
    let mine = true;
    return () => {
      if (!mine) return;
      mine = false;
      holds.current--;
      if (holds.current > 0) return;
      const down = withTiming(0, { duration: DOWN_MS });
      // The keyboard is back in its place, though its first word may be that it has no height (`trueHeight`): nothing
      // moves. None comes: down, as it goes.
      const shown = Keyboard.addListener("keyboardDidShow", () => {
        stop();
        held.value = withDelay(STAYS_MS, down);
      });
      const none = setTimeout(() => {
        stop();
        held.value = down;
      }, BACK_WITHIN_MS);
      const stop = () => {
        shown.remove();
        clearTimeout(none);
        lettingGo.current = null;
      };
      lettingGo.current = stop;
    };
  }, [held]);
  useEffect(() => () => lettingGo.current?.(), []);
  const now = useMemo(
    (): KeyboardNow => ({ height, state: said.state, full, hold }),
    [height, said, full, hold],
  );
  return <KeyboardContext.Provider value={now}>{children}</KeyboardContext.Provider>;
}

/** Keeps the keyboard's place while `over`: something is over the app that puts it away meanwhile. */
export function useKeyboardPlaceHeld(over: boolean): void {
  const { hold } = useKeyboardNow();
  useEffect(() => {
    if (!over) return;
    const letGo = hold();
    return letGo === false ? undefined : letGo;
  }, [over, hold]);
}
