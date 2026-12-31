// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { AppFailure, type ConfigEntry, type FolderPath } from "@omp-app/contracts";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { type Config, useConfig } from "./useConfig";

type Values = Record<string, unknown>;

/** A server whose answers are a moment on their way, and that refuses a write made on another revision than its own. */
class Server {
  revision = 1;
  readonly values: Record<string, Values> = {};
  /** How long a list for every folder is on its way back, this folder's being quick. */
  slow = 5;
  back: () => void = () => undefined;
  readonly client = {
    hasCapability: () => true,
    callsWaiting: () => false,
    quietMs: () => 10_000,
    onOutage: (listener: () => void) => {
      this.back = listener;
      return () => undefined;
    },
    subscribe: async () => ({ onEvent: () => () => undefined, unsubscribe: async () => undefined }),
    port: () => ({
      list: ({ folder }: { folder: string | null }) =>
        this.#answer(
          () => ({
            entries: Object.entries(this.values[folder ?? ""] ?? {}).map(([key, value]) =>
              entry(key, value),
            ),
            revision: String(this.revision),
          }),
          folder === null ? this.slow : 5,
        ),
      write: (args: {
        key: string;
        folder: string | null;
        expectedRevision: string | null;
        value: { value: unknown };
      }) =>
        this.#answer(() => {
          if (args.expectedRevision !== String(this.revision))
            throw new AppFailure({ code: "conflict", message: "changed" } as never);
          this.revision += 1;
          const { key, value } = args;
          this.values[args.folder ?? ""] = {
            ...this.values[args.folder ?? ""],
            [key]: value.value,
          };
          return { entry: entry(key, value.value), revision: String(this.revision) };
        }),
    }),
  } as unknown as AppClient;

  async #answer<T>(work: () => T, back = 5): Promise<T> {
    await wait(5);
    const answer = work();
    await wait(back);
    return answer;
  }
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const entry = (key: string, value: unknown) =>
  ({ key, secret: false, value, source: "global", overrides: [] }) as unknown as ConfigEntry;
const value = (config: Config, key: string): unknown => {
  const has = config.entries.get(key);
  return has === undefined || has.secret ? undefined : has.value;
};

/** Every state the page drew. */
async function page(server: Server, first: string | null = null) {
  const drawn: Config[] = [];
  let folder = first;
  function Page() {
    drawn.push(
      useConfig(server.client, {
        layer: folder === null ? "global" : "project",
        folder: folder as FolderPath | null,
      }),
    );
    return null;
  }
  const shown = await testPage(<Page />);
  return {
    drawn,
    now: () => drawn.at(-1) as Config,
    /** Without `act`, which draws only what is left at its end. */
    settle: async (ms = 60) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
      await vi.advanceTimersByTimeAsync(ms);
      // What the last answer changed is drawn in a task of its own.
      const drawn = Promise.withResolvers<void>();
      setImmediate(drawn.resolve);
      await drawn.promise;
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    },
    switchTo: async (next: string | null) => {
      folder = next;
      await shown.draw(<Page />);
    },
    leave: () => shown.draw(null),
  };
}
const set = (config: Config, key: string, to: unknown) =>
  act(() => void config.write(key, { secret: false, value: to as never }));

beforeEach(() => {
  forgetLastSeen();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => void vi.useRealTimers());

it("switches pressed one after another each stay as pressed", async () => {
  const server = new Server();
  server.values[""] = { a: false, b: false, c: false };
  const { drawn, now, settle } = await page(server);
  await settle();
  const pressed = { a: true, b: true, c: true };
  for (const key of Object.keys(pressed)) await set(now(), key, true);
  const from = drawn.length;
  await settle(150);
  for (const config of drawn.slice(from))
    expect({ a: value(config, "a"), b: value(config, "b"), c: value(config, "c") }).toEqual(
      pressed,
    );
  expect(server.values[""]).toEqual(pressed);
});

it("a switch pressed on and off again does not go on once more by itself", async () => {
  const server = new Server();
  server.values[""] = { a: false };
  const { drawn, now, settle } = await page(server);
  await settle();
  await set(now(), "a", true);
  await set(now(), "a", false);
  const from = drawn.length;
  await settle(100);
  expect(drawn.slice(from).map((config) => value(config, "a"))).not.toContain(true);
  expect(server.values[""]).toEqual({ a: false });
});

it("a page left right after a switch was pressed opens with it as pressed, before and after the answer", async () => {
  const server = new Server();
  server.values[""] = { a: false };
  const first = await page(server);
  await first.settle();
  await set(first.now(), "a", true);
  await first.leave();
  const meanwhile = await page(server);
  expect(value(meanwhile.drawn[0] as Config, "a")).toBe(true);
  await meanwhile.leave();
  // The press is let go half a second after its answer: from then on the kept copy alone says it.
  await meanwhile.settle(650);
  const later = await page(server);
  expect(value(later.drawn[0] as Config, "a")).toBe(true);
});

it("a setting written as the other scope was picked is there when its own is shown again", async () => {
  const server = new Server();
  server.values[""] = { a: false };
  const { drawn, now, settle, switchTo } = await page(server);
  await settle();
  await set(now(), "a", true);
  await switchTo("/here");
  await settle(650);
  const from = drawn.length;
  await switchTo(null);
  // The first drawing still has the other scope's.
  expect(drawn.slice(from + 1).map((config) => value(config, "a"))).not.toContain(false);
});

it("shows what a server replaced meanwhile has, once the line is back", async () => {
  const server = new Server();
  server.values[""] = { a: false };
  const { now, settle } = await page(server);
  await settle();
  server.values[""] = { a: true };
  server.back();
  await settle(400);
  expect(value(now(), "a")).toBe(true);
});

it("an answer for every folder that comes after the switch to this one is not shown as its own", async () => {
  const server = new Server();
  server.slow = 40;
  server.values[""] = { a: "every" };
  server.values["/here"] = { a: "here" };
  const { drawn, now, settle, switchTo } = await page(server);
  await switchTo("/here");
  const from = drawn.length;
  await settle();
  expect(value(now(), "a")).toBe("here");
  expect(drawn.slice(from).map((config) => value(config, "a"))).not.toContain("every");
});
