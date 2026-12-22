import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { chartSvg, type TableChart, WEB_CHART_COLORS } from "@omp-app/visuals";
import { contrast, over, parseHex, type Rgb } from "../../ui/src/theme/derive";
import { nativeTheme, themeTokensIn } from "../src/themeCss";

// The web app's themes as written, without comments as the build leaves them (the phone reads the same blocks from the
// stylesheet the server serves).
const THEMES_CSS = readFileSync(
  new URL("../../ui/src/styles/themes.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");
const THEME_IDS = [...THEMES_CSS.matchAll(/\[data-theme="([^"]+)"\]/g)].map(
  (found) => found[1] ?? "",
);

// A chart with four series, so each series colour is drawn.
const CHART: TableChart = {
  kind: "bar",
  labels: ["a", "b", "c"],
  series: ["w", "x", "y", "z"].map((name, index) => ({ name, values: [1 + index, 2, 3] })),
};

/** Every custom property the chart's SVG reads, by name. */
const chartVars = (): string[] => [
  ...new Set(
    [...chartSvg(CHART, WEB_CHART_COLORS).matchAll(/var\((--[a-z0-9-]+)/g)].map(
      (found) => found[1] ?? "",
    ),
  ),
];

/** A hex colour as RGB, painted over `base` when it has an alpha (`#rrggbbaa`). */
function rgb(value: string | undefined, base?: Rgb): Rgb {
  expect(value).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/i);
  const color = parseHex((value ?? "").slice(0, 7));
  if (value?.length !== 9 || base === undefined) return color;
  return over(color, Number.parseInt(value.slice(7), 16) / 255, base);
}

describe("the chart under a table, in the phone's web view", () => {
  test("reads the theme files of all the web app's themes", () => {
    expect(THEME_IDS.length).toBeGreaterThan(10);
  });

  for (const id of THEME_IDS) {
    test(`${id}: every colour the chart reads is set, and its words stand out from the chat's background`, () => {
      const web = nativeTheme(themeTokensIn(THEMES_CSS, id))?.web ?? {};
      // An unset colour draws in black (the SVG's default fill): unreadable on a dark chat (2026-12-20).
      const unset = chartVars().filter((name) => name !== "--sans" && web[name] === undefined);
      expect(unset).toEqual([]);
      const background = rgb(web["--panel"]);
      // Labels (series names) as body text; the axis numbers as large or secondary text.
      expect(contrast(rgb(web["--t1"], background), background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(web["--t3"], background), background)).toBeGreaterThanOrEqual(3);
    });
  }
});
