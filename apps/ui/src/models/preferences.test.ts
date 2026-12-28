import type { AppClient } from "@omp-app/client";
import type { ModelPreferences } from "@omp-app/contracts";
import { expect, test, vi } from "vitest";
import { ModelPreferencesStore } from "./preferences";

test("a model starred on another device while this one's link was down is starred here once it is back", async () => {
  const saved = (favorites: string[], revision: string) =>
    ({ favorites, hidden: [], revision }) as unknown as ModelPreferences;
  let server = saved([], "r1");
  let back = (): void => undefined;
  const client = {
    port: () => ({ read: async () => server }),
    subscribe: async () => ({
      onEvent: () => () => undefined,
      unsubscribe: async () => undefined,
    }),
    onOutage: (listener: () => void) => {
      back = listener;
      return () => undefined;
    },
    callsWaiting: 0,
    quietMs: () => 0,
  } as unknown as AppClient;
  const store = new ModelPreferencesStore(client);
  await vi.waitFor(() =>
    expect(store.getSnapshot()).toEqual({ kind: "ready", preferences: server }),
  );
  server = saved(["anthropic/one"], "r2");
  back();
  await vi.waitFor(() =>
    expect(store.getSnapshot()).toEqual({ kind: "ready", preferences: server }),
  );
});
