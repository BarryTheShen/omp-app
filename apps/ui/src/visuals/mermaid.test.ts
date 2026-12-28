import { afterEach, expect, it, vi } from "vitest";
import { followFigureTheme } from "./mermaid";

afterEach(() => vi.unstubAllGlobals());

it("a diagram is drawn again once the page's theme has other colours, and not for any other change of the page", () => {
  const page = { colours: { "--t1": "#ededed" } as Record<string, string>, scheme: "dark" };
  let changed = (): void => undefined;
  let watching = false;
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({
    colorScheme: page.scheme,
    getPropertyValue: (name: string) => page.colours[name] ?? "",
  }));
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(heard: () => void) {
        changed = heard;
      }
      observe(): void {
        watching = true;
      }
      disconnect(): void {
        watching = false;
      }
    },
  );
  const drawn: string[] = [];
  const stop = followFigureTheme({} as Element, ({ dark, text }) =>
    drawn.push(`${dark ? "dark" : "light"} ${text}`),
  );
  expect(watching).toBe(true);
  changed();
  expect(drawn).toEqual(["dark #ededed"]);
  page.scheme = "light";
  page.colours = { "--t1": "#1a1a1a" };
  changed();
  expect(drawn).toEqual(["dark #ededed", "light #1a1a1a"]);
  stop();
  expect(watching).toBe(false);
});
