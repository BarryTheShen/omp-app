// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useWatched } from "./useSeen";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
afterEach(() => vi.restoreAllMocks());

it("is watched only in view on a page that is shown", () => {
  let inView: (is: boolean) => void = () => undefined;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
        inView = (isIntersecting) => tell([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const shows = (state: DocumentVisibilityState) => {
    visible.mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const seen: boolean[] = [];
  const Place = () => {
    const place = useRef<HTMLDivElement>(null);
    seen.push(useWatched(place));
    return <div ref={place} />;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Place />));
  expect(seen.at(-1)).toBe(false);
  act(() => inView(true));
  expect(seen.at(-1)).toBe(true);
  act(() => shows("hidden"));
  expect(seen.at(-1)).toBe(false);
  act(() => shows("visible"));
  expect(seen.at(-1)).toBe(true);
  act(() => inView(false));
  expect(seen.at(-1)).toBe(false);
  act(() => root.unmount());
});
