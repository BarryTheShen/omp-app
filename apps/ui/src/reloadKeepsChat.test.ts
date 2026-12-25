import { afterEach, beforeEach, expect, test, vi } from "vitest";

const reloadPage = vi.hoisted(() => vi.fn());
vi.mock("./pageReload", () => ({ reloadPage }));

/** The tab's own storage: a reload keeps it. */
const kept = new Map<string, string>();
let now = 1_000_000;
let controller: object | null = {};

/** A load of the page: its modules are read anew. */
async function load() {
  vi.resetModules();
  const [reloads, cutOff] = await Promise.all([import("./reloadKeepsChat"), import("./cutOff")]);
  return { ...reloads, ...cutOff };
}

beforeEach(() => {
  kept.clear();
  reloadPage.mockClear();
  now = 1_000_000;
  controller = {};
  vi.stubGlobal("navigator", {
    serviceWorker: {
      get controller() {
        return controller;
      },
    },
  });
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  };
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("document", { addEventListener: vi.fn(), visibilityState: "visible" });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a part that comes no other way loads the app again once, and its page is open again after it, that time only", async () => {
  const first = await load();
  expect(first.openAgain).toBeNull();
  expect(first.reloadForPart("dashboard")).toBe(true);
  expect(reloadPage).toHaveBeenCalledExactlyOnceWith("part");

  now += 800;
  const second = await load();
  expect([second.openAgain, second.loadKeepsChat]).toEqual(["dashboard", true]);
  // It did not come after the reload either: the app says so rather than reload without end.
  expect(second.reloadForPart("dashboard")).toBe(false);
  expect((await load()).openAgain).toBeNull();
  now += 60_000;
  expect((await load()).reloadForPart("dashboard")).toBe(true);
  expect(reloadPage).toHaveBeenCalledTimes(2);
});

test("not while a reload would cut off an upload or a recording, nor where the app is not on this device", async () => {
  const page = await load();
  let recording = true;
  page.cutOffByReload(() => recording);
  expect(page.reloadForPart(null)).toBe(false);
  recording = false;
  controller = null;
  expect(page.reloadForPart(null)).toBe(false);
  controller = {};
  expect(page.reloadForPart(null)).toBe(true);
});
