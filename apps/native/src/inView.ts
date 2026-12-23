/**
 * What of the chat is drawn only while it can be seen. omp's reply comes in pieces, each a new state of the chat, and
 * each drew every part that follows it: the chat under a thread being read, and every details tab opened before. The
 * phone's one thread for all that work had none left for the finger (Dec 22 and 23: 5 to 26 draws of the covered chat
 * around each stall in a thread).
 */
import { type ParamListBase, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState } from "react-native";
import type { ChatSnapshot, ChatStore } from "../../ui/src/chat/store";

/** Whether the part of the screen this is drawn in can be seen. */
export const InViewContext = createContext(true);

/**
 * What `read` takes from the chat's state, drawn again when that changes. Out of view it stays as it was seen last, and
 * is the newest again with the draw that brings it back.
 */
export function useChatPart<T>(
  store: Pick<ChatStore, "subscribe" | "getSnapshot">,
  read: (snapshot: ChatSnapshot) => T,
  inView = useContext(InViewContext),
): T {
  const seen = useRef<{ readonly store: typeof store; readonly part: T } | null>(null);
  const subscribe = useCallback(
    (heard: () => void) => (inView ? store.subscribe(heard) : () => undefined),
    [store, inView],
  );
  const part = useSyncExternalStore(subscribe, () =>
    !inView && seen.current?.store === store ? seen.current.part : read(store.getSnapshot()),
  );
  seen.current = { store, part };
  return part;
}

/**
 * Whether the part this is drawn in is looked at now: in view, and the app not behind others. What comes over the line
 * only to be looked at (a live page's pictures, a log, a clock) comes only then: for ten minutes after the app is left
 * it stays connected, and everything else waited behind those pictures.
 */
export function useWatched(): boolean {
  const inView = useContext(InViewContext);
  const front = useSyncExternalStore(
    (heard) => {
      const watch = AppState.addEventListener("change", heard);
      return () => watch.remove();
    },
    // (iOS says "inactive" under its own panels, with the app still to be seen.)
    () => AppState.currentState !== "background",
  );
  return inView && front;
}

/**
 * Whether another screen of the app covers this one. It covers once its slide in is over, and no longer from the start
 * of the slide back, a finger's too: what shows under the finger is the newest.
 */
export function useCovered(): boolean {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const shows = () => setCovered(false);
    const stops = [
      navigation.addListener("transitionStart", ({ data }) => {
        if (!data.closing) shows();
      }),
      // (iOS says the same of a chat under a full-screen sheet of its own: that one is still in front here.)
      navigation.addListener("transitionEnd", ({ data }) => {
        if (data.closing) setCovered(!navigation.isFocused());
      }),
      navigation.addListener("focus", shows),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [navigation]);
  return covered;
}
