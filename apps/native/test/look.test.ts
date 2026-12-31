import { beforeEach, expect, test } from "bun:test";
import "./fakeReactNative";
import { AppFailure } from "@omp-app/contracts";
import { forgetLastSeen, keepLastSeenIn } from "../../ui/src/lastSeen";
import { useLook } from "../src/settings/app/useLook";
import { Part } from "./threads/hooks";

beforeEach(() => {
  forgetLastSeen();
  const kept = new Map<string, string>();
  keepLastSeenIn({
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  } as never);
});

test("a style and a theme picked one after another show from the tap on, and both are saved", async () => {
  let server = { look: { style: "tern" }, revision: "0" };
  const client = {
    onOutage: () => () => undefined,
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    port: () => ({
      read: async () => server,
      set: async (args: { look: { style: string }; expectedRevision: string }) => {
        await Bun.sleep(2);
        if (args.expectedRevision !== server.revision)
          throw new AppFailure({ code: "conflict", message: "changed" } as never);
        server = { look: args.look, revision: String(Number(server.revision) + 1) };
        const answer = server;
        await Bun.sleep(2);
        return answer;
      },
    }),
  };
  const page = new Part(() => useLook(client as never));
  await Bun.sleep(1);
  const style = page.now.change({ style: "paper" } as never);
  const theme = page.now.change({ themeDark: "nord-dark" } as never);
  await Bun.sleep(0);
  const both = { style: "paper", themeDark: "nord-dark" };
  expect(page.now.look as unknown).toEqual(both);
  await style;
  await Bun.sleep(0);
  expect(page.now.look as unknown).toEqual(both);
  await theme;
  expect(server.look as unknown).toEqual(both);
  expect(page.now.problem).toBeNull();
  page.leaves();
});

test("a style picked just before the page is left is marked as it opens again", async () => {
  let look = { style: "tern" };
  const answer = Promise.withResolvers<void>();
  const client = {
    onOutage: () => () => undefined,
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    port: () => ({
      read: async () => ({ look, revision: "0" }),
      set: async (args: { look: typeof look }) => {
        look = args.look;
        await answer.promise;
        return { look, revision: "1" };
      },
    }),
  };
  const page = new Part(() => useLook(client as never));
  const picked = page.now.change({ style: "paper" } as never);
  page.leaves();
  answer.resolve();
  await picked;
  const again = new Part(() => useLook(client as never));
  expect(again.now.look as unknown).toEqual({ style: "paper" });
  again.leaves();
});
