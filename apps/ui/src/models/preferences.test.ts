import type { AppClient } from "@omp-app/client";
import { AppFailure, applyModelPreferenceChange, type ModelPreferences } from "@omp-app/contracts";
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

test("models starred quickly one after another keep their stars while each is saved", async () => {
  let server = { favorites: [], hidden: [], revision: "0" } as unknown as ModelPreferences;
  const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
  const client = {
    port: () => ({
      read: async () => {
        await wait();
        return server;
      },
      set: async (args: { model: string; favorite: boolean; expectedRevision: string }) => {
        await wait();
        if (args.expectedRevision !== server.revision)
          throw new AppFailure({ code: "conflict", message: "changed" } as never);
        server = {
          ...applyModelPreferenceChange(server, args.model, { favorite: args.favorite }),
          revision: String(Number(server.revision) + 1),
        } as ModelPreferences;
        const answer = server;
        await wait();
        return answer;
      },
    }),
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    onOutage: () => () => undefined,
  } as unknown as AppClient;
  const store = new ModelPreferencesStore(client);
  const starred = (): readonly string[] => {
    const now = store.getSnapshot();
    return now.kind === "ready" ? now.preferences.favorites : [];
  };
  await vi.waitFor(() => expect(store.getSnapshot()).toMatchObject({ preferences: server }));
  const shown: number[] = [];
  const saves = ["a/1", "a/2", "a/3"].map((model) => store.change(model, { favorite: true }));
  store.subscribe(() => shown.push(starred().length));
  await Promise.all(saves);
  expect(new Set(shown)).toEqual(new Set([3]));
  expect(server.favorites).toHaveLength(3);
});
