import type { AppClient, AppClientSubscription } from "@omp-app/client";
import { useSyncExternalStore } from "react";
import { afterOutage, follow } from "./follow";
import type { LastSeen } from "./lastSeen";

/**
 * A small answer of the server that places all over the app need before they can draw themselves whole (voice input's
 * settings: whether a box has a microphone). It is what this device saw last from the first frame on, and it is read once
 * for each link and then follows its events, however many places show it. Each box used to read it for itself and drew
 * itself without it meanwhile: over a slow link the box changed under the hand each time a thread was opened (Dec 22).
 */
export function known<T>(options: {
  readonly kept: LastSeen<T>;
  readonly read: (client: AppClient) => Promise<T>;
  readonly changes: (client: AppClient) => Promise<AppClientSubscription<T>>;
}): (client: AppClient) => T | null {
  const { kept, read, changes } = options;
  const entries = new WeakMap<AppClient, Entry<T>>();
  const entryOf = (client: AppClient): Entry<T> => {
    const held = entries.get(client);
    if (held !== undefined) return held;
    const listeners = new Set<() => void>();
    const entry: Entry<T> = {
      value: kept.get() ?? null,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    entries.set(client, entry);
    const show = (next: T): void => {
      if (JSON.stringify(next) === JSON.stringify(entry.value)) return;
      kept.set(next);
      entry.value = next;
      for (const listener of listeners) listener();
    };
    const ask = (): void => void read(client).then(show, () => undefined);
    // Followed for as long as the client lives: the next box to open has it.
    follow(changes(client), show);
    afterOutage(client, ask);
    ask();
    return entry;
  };
  return (client) => {
    const entry = entryOf(client);
    return useSyncExternalStore(
      entry.subscribe,
      () => entry.value,
      () => entry.value,
    );
  };
}

interface Entry<T> {
  value: T | null;
  readonly subscribe: (listener: () => void) => () => void;
}
