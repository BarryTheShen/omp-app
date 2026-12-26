import type { Item, Rect } from "./desktop";

/** Names a person gave, addresses and what a chat holds may end in "…"; the app's own words may not. */
const MAY_BE_CUT = /ChatListRow|ThreadRow|Rich|TextArea|TextField|Highlighted|Path/;

const right = (rect: Rect): number => rect.x + rect.w;
const bottom = (rect: Rect): number => rect.y + rect.h;
const shared = (a: Rect, b: Rect): { w: number; h: number } => ({
  w: Math.min(right(a), right(b)) - Math.max(a.x, b.x),
  h: Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y),
});
const cutTo = (rect: Rect, by: Rect | undefined): Rect => {
  if (by === undefined) return rect;
  const { w, h } = shared(rect, by);
  return {
    x: Math.max(rect.x, by.x),
    y: Math.max(rect.y, by.y),
    w: Math.max(0, w),
    h: Math.max(0, h),
  };
};
const named = (item: Item): string =>
  `${JSON.stringify((item.text ?? "").slice(0, 50))} (${item.kind}${item.id ? ` ${item.id}` : ""} at ${Math.round(item.x)},${Math.round(item.y)}, ${Math.round(item.w)}x${Math.round(item.h)})`;

/**
 * What is wrong with how a screen is laid out, whatever it shows: words over other words, words past the window's edge,
 * words that stop short of their end without saying so.
 */
export function faults(items: readonly Item[], size: readonly [number, number]): string[] {
  const out: string[] = [];
  // Each popup hides what is under it, so words are held against those of the same surface only.
  const surfaces: Item[][] = [[]];
  for (const item of items) {
    if (item.kind === "PopupItem") surfaces.push([]);
    if (item.drawn !== undefined && (item.text ?? "").trim() !== "") surfaces.at(-1)?.push(item);
  }
  for (const words of surfaces) {
    const shown = words.map((item) => ({ item, at: cutTo(item.drawn as Rect, item.seen) }));
    for (const { item, at } of shown) {
      const drawn = item.drawn as Rect;
      if (at.w < 1 || at.h < 1) continue;
      // Of a long line of code only what its block shows: the rest is there by scrolling it sideways.
      if (at.x < -1 || right(at) > size[0] + 1)
        out.push(`past the window's edge: ${named(item)}`);
      if (
        item.seen === undefined &&
        drawn.w > item.w + 2 &&
        !item.cut &&
        !MAY_BE_CUT.test(item.kind)
      )
        out.push(`wider than its place by ${Math.round(drawn.w - item.w)}: ${named(item)}`);
    }
    for (const [at, one] of shown.entries())
      for (const other of shown.slice(at + 1)) {
        const both = shared(one.at, other.at);
        if (
          both.w > 3 &&
          both.h > 4 &&
          !(one.item.text === other.item.text && both.w > one.at.w - 3)
        )
          out.push(`over each other: ${named(one.item)} and ${named(other.item)}`);
      }
  }
  return [...new Set(out)];
}

/** The app's own words that end in "…" for want of room. */
export const shortened = (items: readonly Item[]): string[] =>
  items.filter((item) => item.cut === true && !MAY_BE_CUT.test(item.kind)).map(named);
