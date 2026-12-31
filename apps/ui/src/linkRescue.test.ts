import type { AppClient, ConnectionState, ConnectionStateEvent } from "@omp-app/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cutOffByReload } from "./cutOff";
import {
  AFTER_ANSWER_MS,
  LAST_TRY_MS,
  RESCUE_AT_MOST_EVERY_MS,
  rescueIfServerAnswers,
  STUCK_AFTER_MS,
  watchStuckLink,
} from "./linkRescue";
import { reloadKeepingChat } from "./reloadKeepsChat";

// The page's own reload helpers listen on `document`, which a test run has none of; the test passes its own reload.
vi.mock("./reloadKeepsChat", () => ({ reloadKeepingChat: vi.fn() }));

/** The page's storage and address, as the browser has them. */
beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  vi.stubGlobal("window", { location: { pathname: "/" } });
});
afterEach(() => vi.unstubAllGlobals());

const answering = (ok: boolean) => vi.fn(async () => new Response("", { status: ok ? 200 : 502 }));

test("a stuck link reloads the page only while its server answers, and at most once in a while", async () => {
  let now = 1_000_000;
  const reload = vi.fn();
  // The server is down (or the device offline): no reload, a reload would not help.
  expect(
    await rescueIfServerAnswers("stuck", 20_000, {
      fetcher: answering(false),
      reload,
      now: () => now,
    }),
  ).toBe(false);
  expect(
    await rescueIfServerAnswers("stuck", 20_000, {
      fetcher: vi.fn(async () => {
        throw new TypeError("Load failed");
      }),
      reload,
      now: () => now,
    }),
  ).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  // It answers while the link does not: the page's own connection is stuck.
  expect(
    await rescueIfServerAnswers("stuck", 20_000, {
      fetcher: answering(true),
      reload,
      now: () => now,
    }),
  ).toBe(true);
  expect(reload).toHaveBeenCalledTimes(1);
  // Stuck again soon after: no loop.
  now += RESCUE_AT_MOST_EVERY_MS - 1;
  expect(
    await rescueIfServerAnswers("stuck", 20_000, {
      fetcher: answering(true),
      reload,
      now: () => now,
    }),
  ).toBe(false);
  // The person's own Reconnect now still reloads.
  expect(
    await rescueIfServerAnswers("button", 6_000, {
      fetcher: answering(true),
      reload,
      now: () => now,
    }),
  ).toBe(true);
  now += RESCUE_AT_MOST_EVERY_MS;
  expect(
    await rescueIfServerAnswers("stuck", 20_000, {
      fetcher: answering(true),
      reload,
      now: () => now,
    }),
  ).toBe(true);
  expect(reload).toHaveBeenCalledTimes(3);
});

test("a recording under way is not ended by a reload nobody asked for", async () => {
  let recording = true;
  cutOffByReload(() => recording);
  const reload = vi.fn();
  const options = { fetcher: answering(true), reload };
  expect(await rescueIfServerAnswers("stuck", 20_000, options)).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  expect(await rescueIfServerAnswers("button", 20_000, options)).toBe(true);
  recording = false;
  sessionStorage.removeItem("omp-app:link-rescue");
  expect(await rescueIfServerAnswers("stuck", 20_000, options)).toBe(true);
});

for (const [then, reloads] of [
  ["keeps going when its link comes up right after", 0],
  ["keeps going when the server is gone again by then", 0],
  ["reloads when its link stays down all the same", 1],
] as const)
  test(`a page whose server answers again ${then}`, async () => {
    vi.useFakeTimers();
    vi.mocked(reloadKeepingChat).mockClear();
    const page = { addEventListener: () => {}, removeEventListener: () => {} };
    vi.stubGlobal("document", { visibilityState: "visible", ...page });
    vi.stubGlobal("window", {
      location: { pathname: "/" },
      setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
      clearTimeout: (timer: number) => clearTimeout(timer),
    });
    vi.stubGlobal("fetch", answering(true));
    let state: ConnectionState = "open";
    let tell: (event: ConnectionStateEvent) => void = () => {};
    const stop = watchStuckLink({
      get connectionState() {
        return state;
      },
      nudge: () => {},
      onConnectionState: (listener: typeof tell) => {
        tell = listener;
        return () => {};
      },
    } as unknown as AppClient);
    const goes = (to: ConnectionState): void => {
      state = to;
      tell({ state } as ConnectionStateEvent);
    };
    goes("reconnecting");
    await vi.advanceTimersByTimeAsync(STUCK_AFTER_MS + LAST_TRY_MS + 500);
    expect(reloadKeepingChat).not.toHaveBeenCalled();
    if (then.includes("link comes up")) goes("open");
    if (then.includes("gone again")) vi.stubGlobal("fetch", answering(false));
    await vi.advanceTimersByTimeAsync(AFTER_ANSWER_MS);
    expect(reloadKeepingChat).toHaveBeenCalledTimes(reloads);
    stop();
    vi.useRealTimers();
  });
