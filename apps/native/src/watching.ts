import { NavigationContext } from "@react-navigation/native";
import { useCallback, useContext, useEffect, useRef } from "react";
import { useLatest } from "./latest";

/**
 * Calls `watch` as a part of the screen begins or ends to have a place to watch: watching is turned on (`on`), the part
 * is laid out (give what this returns to its `onLayout`), and its screen is the one in front (a part outside any screen
 * counts as in front). Nothing is drawn for it: kept as states, a message box and a chat's top bar were drawn once more
 * each time a page went over them or away.
 */
export function useWatching(on: boolean, watch: (watching: boolean) => void): () => void {
  const navigation = useContext(NavigationContext);
  const laidOut = useRef(false);
  const watched = useRef(false);
  const look = useLatest(() => {
    const now = on && laidOut.current && (navigation?.isFocused() ?? true);
    if (now === watched.current) return;
    watched.current = now;
    watch(now);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the switch turned is the cue
  useEffect(look, [on, look]);
  useEffect(() => {
    if (navigation === undefined) return;
    const stops = [navigation.addListener("focus", look), navigation.addListener("blur", look)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [navigation, look]);
  return useCallback(() => {
    laidOut.current = true;
    look();
  }, [look]);
}
