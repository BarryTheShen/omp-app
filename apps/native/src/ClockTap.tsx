/**
 * Hears a tap on the clock for a list that goes to its top in the app's own way (`wayToTop.ts`).
 *
 * iOS tells no app of that tap: it glides the scroll view that has `scrollsToTop` to its top, and React Native always lets
 * it. So a scroll view with nothing in it has that here, out of sight at the screen's top, and its first move is the tap.
 */
import { useCallback, useEffect, useRef } from "react";
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from "react-native";

/** Where it rests: so far from its top that iOS's glide shows with its first picture. */
const REST = { x: 0, y: 1_000 };
/** Such a glide is over by then, whether iOS told of its end or not. */
const GLIDES_MS = 1_500;

export function ClockTap({ on, onTap }: { readonly on: boolean; readonly onTap: () => void }) {
  const view = useRef<ScrollViewInstance>(null);
  /** From a tap until it rests again. */
  const gliding = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rests = useCallback(() => {
    if (gliding.current !== null) clearTimeout(gliding.current);
    gliding.current = null;
    view.current?.scrollTo({ ...REST, animated: false });
  }, []);
  useEffect(
    () => () => {
      if (gliding.current !== null) clearTimeout(gliding.current);
    },
    [],
  );
  const moved = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    // (React Native lays iOS's glide to a hand, and a way back that the app asked for only while it heard of no end of it.)
    const { contentOffset, responderIgnoreScroll } = nativeEvent;
    if (gliding.current !== null || responderIgnoreScroll !== false || contentOffset.y >= REST.y)
      return;
    gliding.current = setTimeout(rests, GLIDES_MS);
    onTap();
  };
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.place}
    >
      <ScrollView
        ref={view}
        scrollsToTop={on}
        contentOffset={REST}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustsScrollIndicatorInsets={false}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={1}
        onScroll={moved}
        onScrollToTop={rests}
      >
        <View style={styles.room} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", top: 0, left: 0, right: 0, height: 2 },
  room: { height: 2 * REST.y },
});
