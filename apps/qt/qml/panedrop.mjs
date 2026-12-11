// Where a chat dragged from the list lands on a window (#2771, #2790), as the web's `workspace/dropRegions.ts` and
// `DropGuides.tsx`: let go in a window's middle rectangle it shows there; anywhere else the window's nearest edge splits it
// on that side. The regions use the Rust side's direction names (`pane_direction`).

/** The middle rectangle of a window: the inner half of its width and of its height (the web's `MIDDLE_FROM`/`MIDDLE_TO`). */
export const MIDDLE_FROM = 0.25;
export const MIDDLE_TO = 0.75;

/** What the lit part of the window says, as the web's guide labels. */
export const LABELS = {
  center: "Open here",
  left: "Split left",
  right: "Split right",
  up: "Split above",
  down: "Split below",
};

/** The region of a `width`×`height` window a point `x`, `y` (from its top-left) is in; null outside it. */
export function regionAt(width, height, x, y) {
  if (width <= 0 || height <= 0 || x < 0 || y < 0 || x >= width || y >= height) return null;
  const across = x / width;
  const down = y / height;
  if (across >= MIDDLE_FROM && across < MIDDLE_TO && down >= MIDDLE_FROM && down < MIDDLE_TO) return "center";
  const sides = [
    ["left", across],
    ["right", 1 - across],
    ["up", down],
    ["down", 1 - down],
  ];
  return sides.reduce((best, side) => (side[1] < best[1] ? side : best))[0];
}

/** The part of the window a region lights, as fractions of it: the whole for the middle, else the half that splits off. */
export function guideOf(region) {
  switch (region) {
    case "left":
      return { x: 0, y: 0, width: 0.5, height: 1 };
    case "right":
      return { x: 0.5, y: 0, width: 0.5, height: 1 };
    case "up":
      return { x: 0, y: 0, width: 1, height: 0.5 };
    case "down":
      return { x: 0, y: 0.5, width: 1, height: 0.5 };
    default:
      return { x: 0, y: 0, width: 1, height: 1 };
  }
}
