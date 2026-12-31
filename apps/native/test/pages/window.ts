/** What a browser's page finds around it, as far as the app asks: its window, its document, and its device's database. */
import { keepLastSeenIn } from "../../../ui/src/lastSeen";
import { mine } from "./own";

/** The chats each browser keeps. */
const databases = new Map<string, Map<string, unknown>>();
export const newDatabases = (): void => databases.clear();

/** An `indexedDB` with one store, as `idb-keyval` uses it. */
function database() {
  const asked = (result: unknown) => {
    const request = { result, onsuccess: null as (() => void) | null };
    queueMicrotask(() => queueMicrotask(() => request.onsuccess?.()));
    return request;
  };
  const transaction = () => {
    const kept = mine(databases);
    const done = { oncomplete: null as (() => void) | null, commit: () => undefined };
    queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => done.oncomplete?.())));
    const store = {
      transaction: done,
      get: (key: string) => asked(structuredClone(kept.get(key))),
      put: (value: unknown, key: string) => asked(void kept.set(key, structuredClone(value))),
      delete: (key: string) => asked(void kept.delete(key)),
      clear: () => asked(kept.clear()),
    };
    return { objectStore: () => store };
  };
  return { open: () => asked({ transaction }) };
}

/** The page's window, as far as a chat looks at it. */
export const page = Object.assign(new EventTarget(), {
  visibilityState: "visible" as "visible" | "hidden",
  hasFocus: () => true,
  querySelector: () => null,
  documentElement: { hasAttribute: () => false },
});
const NAMES = ["document", "window", "matchMedia", "indexedDB"] as const;
const before = NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));

export function beginPages(): void {
  const frame = Object.assign(new EventTarget(), {
    location: { search: "", hash: "" },
    screen: { width: 1_440, height: 900 },
    innerWidth: 1_440,
    innerHeight: 900,
    devicePixelRatio: 2,
    matchMedia: () => ({ matches: false }),
  });
  const values = { document: page, window: Object.assign(frame, { self: frame, top: frame }) };
  const { matchMedia } = frame;
  for (const [name, value] of Object.entries({ ...values, matchMedia, indexedDB: database() }))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}

export function endPages(): void {
  // The lists the last course left are no other test's: one that ran after it in the same process began with them.
  keepLastSeenIn(null);
  NAMES.forEach((name, at) => {
    const was = before[at];
    if (was === undefined) delete (globalThis as Record<string, unknown>)[name];
    else Object.defineProperty(globalThis, name, was);
  });
}
