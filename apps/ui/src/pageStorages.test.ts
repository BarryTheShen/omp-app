import { afterEach, expect, test, vi } from "vitest";
import { pageStorages } from "./pageStorages";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a browser tab and the first desktop window keep what they show past a reload and for the next start", () => {
  vi.stubGlobal("sessionStorage", { name: "session" });
  vi.stubGlobal("localStorage", { name: "local" });
  const names = (desktop: boolean, search: string) =>
    pageStorages(desktop, search).map((each) => (each as unknown as { name: string }).name);
  expect(names(false, "")).toEqual(["session", "local"]);
  expect(names(false, "?window=2")).toEqual(["session", "local"]);
  expect(names(true, "")).toEqual(["session", "local"]);
  expect(names(true, "?window=main")).toEqual(["session", "local"]);
  expect(names(true, "?window=2")).toEqual(["session"]);
});
