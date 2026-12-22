/**
 * What a view showed last, so it shows that at once when it opens again (in another pane, for a new chat, the panel
 * shown again) while it asks for the current one, which then replaces it. A view that passes `check` also keeps it on
 * this device (the browser's storage, the phone app's files), so a reload or a launch shows it at once too; what is kept
 * goes through `check` before it is used, since an older version of the app may have written it.
 */
import { useCallback, useState } from "react";

const STORAGE_PREFIX = "omp-app.ui.last.";
const memory = new Map<string, unknown>();

/** Where checked values are kept past a reload or a launch. */
export interface LastSeenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

let given: LastSeenStorage | null = null;

/** Read where it is used, inside a `try`: a browser that blocks its storage throws on reading it. */
const storage = (): LastSeenStorage => given ?? localStorage;

/** Keeps values in `place` from now on, for an app without a browser's storage; those of the place before are let go. */
export function keepLastSeenIn(place: LastSeenStorage): void {
  given = place;
  memory.clear();
}

export interface LastSeen<T> {
  readonly get: () => T | undefined;
  readonly set: (value: T) => void;
}

export function lastSeen<T>(key: string, check?: (stored: unknown) => T | undefined): LastSeen<T> {
  const storageKey = STORAGE_PREFIX + key;
  return {
    get: () => {
      if (memory.has(key)) return memory.get(key) as T;
      if (check === undefined) return undefined;
      let value: T | undefined;
      try {
        const text = storage().getItem(storageKey);
        value = text === null ? undefined : check(JSON.parse(text));
      } catch {
        return undefined;
      }
      if (value !== undefined) memory.set(key, value);
      return value;
    },
    set: (value) => {
      memory.set(key, value);
      if (check === undefined) return;
      try {
        storage().setItem(storageKey, JSON.stringify(value));
      } catch {
        // Storage is full or blocked: this page still has it.
      }
    },
  };
}

/** A value of the contracts' `schema`, as `lastSeen`'s check. */
export function checkedBy<T>(schema: {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}): (stored: unknown) => T | undefined {
  return (stored) => {
    const parsed = schema.safeParse(stored);
    return parsed.success ? parsed.data : undefined;
  };
}

/** A view's value that starts as this device saw it last (null: never) and keeps each new one it shows. */
export function useLastSeen<T>(kept: LastSeen<T>): readonly [T | null, (value: T) => void] {
  const [value, setValue] = useState<T | null>(() => kept.get() ?? null);
  const show = useCallback(
    (next: T) => {
      kept.set(next);
      setValue(next);
    },
    [kept],
  );
  return [value, show];
}
