/**
 * What can be seen, and what of a store is drawn only while it can. omp's reply comes in pieces and Workbench's threads
 * change with each thing an agent writes, and each piece drew every part that follows it: the chat and its Workbench
 * under a thread being read, every details tab opened before, the chat list in its shut drawer. The phone's one thread
 * for all that work had none left for the finger (Dec 22 to 24: 13 hitches of 200 ms and more in 77 minutes, all as a
 * chat or a thread opened or closed).
 *
 * React Navigation's own `freezeOnBlur` is no way to this: it hides a frozen screen's views, so what shows under the
 * finger on the way back is empty and its list starts over, and it leaves the screen right under the top one alone.
 */
import type { AppClient } from "@omp-app/client";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { AppState } from "react-native";
import type { ChatSnapshot, ChatStore } from "../../ui/src/chat/store";
import { type ListState, sharedListOf } from "../../ui/src/panels/workbench/threads";
import { minutes } from "./minutes";
import { Sight } from "./sight";

/** Whether the part of the screen this is drawn in can be seen. */
export const SightContext = createContext(new Sight());

/** The same, for what does something else out of sight: drawn again as it changes. */
export function useInSight(sight = useContext(SightContext)): boolean {
  return useSyncExternalStore(sight.subscribe, sight.now);
}

/**
 * For what opens by itself a moment after a press: says then whether the part it was pressed in is still in front, and
 * still about what it was about at the press (`about`: a panel stays as its chat changes).
 */
export function useStillHere<T>(about: T): (atPress: T) => boolean {
  const sight = useContext(SightContext);
  const shown = useRef<{ readonly about: T } | null>(null);
  useLayoutEffect(() => {
    shown.current = { about };
    return () => {
      shown.current = null;
    };
  }, [about]);
  return useCallback(
    (atPress) => shown.current !== null && shown.current.about === atPress && sight.now(),
    [sight],
  );
}

/**
 * What `read` takes from a store, drawn again when that changes. Out of sight it stays as it was seen last, nothing is
 * drawn for it, and as it comes back only what changed meanwhile is, in the same go. The store is followed all along:
 * Workbench's list reads itself again when nobody follows it any more. `read` gives the same object for the same state.
 */
export function usePart<S, T>(
  store: { readonly subscribe: (heard: () => void) => () => void; readonly getSnapshot: () => S },
  read: (state: S) => T,
  sight = useContext(SightContext),
): T {
  const seen = useRef<{ readonly store: typeof store; readonly part: T } | null>(null);
  const subscribe = useCallback(
    (heard: () => void) => {
      const stopNews = store.subscribe(() => {
        if (sight.now()) heard();
      });
      const stopSight = sight.subscribe(heard);
      return () => {
        stopNews();
        stopSight();
      };
    },
    [store, sight],
  );
  const part = useSyncExternalStore(subscribe, () =>
    !sight.now() && seen.current?.store === store ? seen.current.part : read(store.getSnapshot()),
  );
  seen.current = { store, part };
  return part;
}

/** A part of a chat's state, while it can be seen (`usePart`). */
export const useChatPart = <T>(
  store: Pick<ChatStore, "subscribe" | "getSnapshot">,
  read: (snapshot: ChatSnapshot) => T,
  sight?: Sight,
): T => usePart(store, read, sight);

/** A part of Workbench's list (`useWorkThreadList`), while it can be seen. */
export const useThreads = <T>(
  client: AppClient,
  read: (threads: ListState) => T,
  sight?: Sight,
): T => usePart(sharedListOf(client), read, sight);

/**
 * Draws a part again as a minute is full, for its words that say how long ago something was; one out of sight as it is
 * seen again, if a minute was full meanwhile.
 */
export const useMinutes = (): number => usePart(minutes, sameNumber);
const sameNumber = (minute: number): number => minute;

/**
 * Whether the part this is drawn in is looked at now: in view, and the app not behind others. What comes over the line
 * only to be looked at (a live page's pictures, a log, a clock) comes only then: for ten minutes after the app is left
 * it stays connected, and everything else waited behind those pictures.
 */
export function useWatched(): boolean {
  const inView = useInSight();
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
