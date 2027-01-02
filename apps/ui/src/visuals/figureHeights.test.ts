import { expect, test } from "vitest";
import { FigureHeights } from "./figureHeights";

/** A browser's storage for a page's loads. */
function storage() {
  const kept = new Map<string, string>();
  return {
    kept,
    open: () => ({
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    }),
  };
}

test("a figure has the height it was drawn at in this width and theme, after a reload too", () => {
  const { open } = storage();
  const first = new FigureHeights(open);
  first.set("mermaid-a", 600, "dark", 310.4);
  first.set("mermaid-a", 360, "dark", 250);
  first.keep();
  const next = new FigureHeights(open);
  expect(next.get("mermaid-a", 604, "dark")).toBe(310);
  expect(next.get("mermaid-a", 360, "dark")).toBe(250);
  expect(next.get("mermaid-b", 600, "dark")).toBeUndefined();
});

test("in a width or a theme it was not drawn in, it is as it was drawn last", () => {
  const heights = new FigureHeights(storage().open);
  heights.set("ui-a", 600, "dark", 310);
  heights.set("ui-a", 600, "light", 330);
  expect(heights.get("ui-a", 600, "dark")).toBe(310);
  expect(heights.get("ui-a", 900, "dark")).toBe(330);
});

test("a figure nobody saw for a month is forgotten, and only the newest are kept", () => {
  const { open } = storage();
  let day = 100;
  const first = new FigureHeights(open, () => day);
  first.set("old", 600, "dark", 100);
  first.keep();
  day = 131;
  const next = new FigureHeights(open, () => day);
  expect(next.get("old", 600, "dark")).toBeUndefined();
  for (let each = 0; each < 400; each += 1) next.set(`figure-${each}`, 600, "dark", 100);
  next.keep();
  const last = new FigureHeights(open, () => day);
  expect(last.get("figure-0", 600, "dark")).toBeUndefined();
  expect(last.get("figure-399", 600, "dark")).toBe(100);
});

test("two windows keep what each saw", () => {
  const { open } = storage();
  const [one, two] = [new FigureHeights(open), new FigureHeights(open)];
  one.set("a", 600, "dark", 100);
  two.set("b", 600, "dark", 200);
  one.keep();
  two.keep();
  const next = new FigureHeights(open);
  expect([next.get("a", 600, "dark"), next.get("b", 600, "dark")]).toEqual([100, 200]);
});

test("what another program wrote there is no height", () => {
  const { kept, open } = storage();
  for (const text of ["{", "7", '[["a",[{"height":"x"}]],["b"],3]', '[["a",null]]']) {
    kept.set("omp-app:figure-heights", text);
    expect(new FigureHeights(open).get("a", 600, "dark")).toBeUndefined();
  }
});
