/**
 * The key that puts the keyboard away. An iPhone's keyboard has none, and in a field of several lines its return key
 * starts a new one. While the keyboard is up the key stands at the right, over the text, just above whatever stands on
 * the keyboard: the same in every place with a field. An iPad's keyboard has this key itself.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useState,
} from "react";
import { type DimensionValue, Keyboard, Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeOut, useAnimatedStyle } from "react-native-reanimated";
import { Glass, Icon } from "./chrome";
import { useKeyboardHeight } from "./KeyboardArea";
import { useRoomBelow } from "./keyboard";
import { useKeyboardUp } from "./tightRoom";

const IPAD = Platform.OS === "ios" && Platform.isPad;
const SIZE = 36;
const OVER_FOOT = 10;

/** How much of a list's foot the key stands over now: 0 while it is not there. */
export function useKeyboardKeyRoom(): number {
  const up = useKeyboardUp();
  return IPAD || !up ? 0 : SIZE + OVER_FOOT;
}

/**
 * That room, at the end of a list that is scrolled with the keyboard up. Most put it away as they are scrolled, and the
 * key with it.
 */
export function KeyboardKeyRoom(): ReactNode {
  const height = useKeyboardKeyRoom();
  return height === 0 ? null : <View style={{ height }} />;
}

/**
 * The same under a row of a chat that reaches the box with something to press at its right (an error's card): `onRoom`
 * hears how much, and 0 once the row is not the last.
 */
export function KeyOverRow({ onRoom }: { readonly onRoom: (px: number) => void }): ReactNode {
  const height = useKeyboardKeyRoom();
  useLayoutEffect(() => {
    onRoom(height);
    return () => onRoom(0);
  }, [height, onRoom]);
  return null;
}

/** In a view whose foot goes up with the keyboard. `bottom`: how much of that foot is taken by what the key stands on. */
export function KeyboardKey({ bottom }: { readonly bottom: DimensionValue }): ReactNode {
  const up = useKeyboardUp();
  if (IPAD || !up) return null;
  return (
    <Animated.View
      entering={FadeIn.duration(160)}
      exiting={FadeOut.duration(120)}
      style={[styles.key, { bottom }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Hide keyboard"
        onPress={() => Keyboard.dismiss()}
        hitSlop={8}
        style={({ pressed }) => pressed && styles.pressed}
      >
        <Glass style={styles.glass}>
          <Icon name="keyboard.chevron.compact.down" size={17} />
        </Glass>
      </Pressable>
    </Animated.View>
  );
}

const OwnKeyContext = createContext<() => () => void>(() => () => undefined);

/** For a part that has the key itself (a message box, over itself): the page it is on shows none. */
export function useOwnKeyboardKey(): void {
  const own = useContext(OwnKeyContext);
  useLayoutEffect(own, [own]);
}

/**
 * A page, a sheet or a module of the details, with the key over the keyboard while nothing in it has one of its own.
 * `inner`: something stands under it (the details' tabs), and its foot is not the window's.
 */
export function KeyboardKeyPlace({
  inner = false,
  children,
}: {
  readonly inner?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const [owned, setOwned] = useState(0);
  const own = useCallback(() => {
    setOwned((now) => now + 1);
    return () => setOwned((now) => now - 1);
  }, []);
  return (
    <OwnKeyContext.Provider value={own}>
      {children}
      {IPAD || owned > 0 ? null : <OverKeyboard inner={inner} />}
    </OwnKeyContext.Provider>
  );
}

function OverKeyboard({ inner }: { inner: boolean }): ReactNode {
  const height = useKeyboardHeight();
  const { below, ref, onLayout } = useRoomBelow();
  const lifted = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(height.value - (inner ? below.value : 0), 0) }],
  }));
  return (
    <View ref={ref} onLayout={onLayout} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, lifted]}>
        <KeyboardKey bottom={0} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  key: { position: "absolute", right: 14, marginBottom: OVER_FOOT },
  glass: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
});
