/**
 * The chart under a table with numbers (`tableChart`), drawn as SVG text by every app alike: the web puts it in the
 * page (its colours are CSS variables there), the iPhone and Qt apps draw it as an image (colours given as values).
 * Colours go in `style` (CSS variables work there, not in presentation attributes). Every part carries a class and a
 * `--d` delay for the build-up: gridlines (`vc-grid`), bars growing from the baseline
 * left to right (`vc-bar`) or a line drawing along x (`vc-line`, `vc-dot`), axis labels (`vc-axis`), legend rows
 * (`vc-key`, then `vc-val` a beat later). With `staged`, the SVG carries its own `<style>` for that build-up (for an
 * image); without, it is the finished chart and the page's own CSS may stage it.
 */

import type { TableChart } from "./table";

export interface ChartColors {
  /** One colour per series, in order (repeated when there are more series). */
  series: readonly string[];
  text: string;
  muted: string;
  grid: string;
  font: string;
}

/**
 * The colours of a chart drawn in a page with the web app's stylesheet (the web app, the phone's figure views): the
 * theme's CSS variables, which work in the chart's `style`. A web view that draws it sets every name (the phone's
 * `themeCss.ts`): an unset one falls back to black.
 */
export const WEB_CHART_COLORS: ChartColors = {
  series: ["var(--accent)", "var(--ok)", "var(--warn)", "var(--live)"],
  text: "var(--t1)",
  muted: "var(--t3)",
  grid: "var(--l3)",
  font: "var(--sans)",
};

export interface ChartOptions {
  width?: number;
  height?: number;
  /** The build-up inside the SVG itself (for an image), moved back by `elapsedMs`. */
  staged?: boolean;
  elapsedMs?: number;
}

const escapeXml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** A value as a short label: 1234 → 1.2k, 0.25 → 0.25, with the series' unit. */
export function chartValueLabel(value: number, unit?: string): string {
  const abs = Math.abs(value);
  let text: string;
  if (abs >= 1e9) text = `${trim(value / 1e9)}B`;
  else if (abs >= 1e6) text = `${trim(value / 1e6)}M`;
  else if (abs >= 1e4) text = `${trim(value / 1e3)}k`;
  else text = trim(value);
  if (!unit) return text;
  return "$€£¥".includes(unit) ? `${unit}${text}` : unit === "%" ? `${text}%` : `${text} ${unit}`;
}

/** Two decimals, and under 1 two digits that count: 0.003 is not 0. */
function trim(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Math.abs(value) < 1 ? Number(value.toPrecision(2)) : Math.round(value * 100) / 100);
}

/** Round axis steps: the smallest of 1, 2, 2.5, 5 × 10ⁿ giving at most 5 lines. */
function niceStep(span: number): number {
  if (span <= 0) return 1;
  const raw = span / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const factor of [1, 2, 2.5, 5, 10]) if (factor * power >= raw) return factor * power;
  return 10 * power;
}

/** A series' range in the legend ("42.6%–73.6%"), or nothing when it has no values. */
function legendRange(series: TableChart["series"][number]): string {
  const shown = series.values.filter((v): v is number => v !== null);
  return shown.length
    ? `${chartValueLabel(Math.min(...shown), series.unit)}–${chartValueLabel(Math.max(...shown), series.unit)}`
    : "";
}

/**
 * How many legend entries share a line: two while every entry (swatch, name, range) fits half the width, else one each,
 * so a long name never runs its range into the next entry (the owner's phone, 2026-12-10). Widths are estimated at
 * 8 px a character, a little over the 13 px fonts' average, as a narrow screen draws them wider.
 */
function legendColumns(chart: TableChart, width: number): 1 | 2 {
  const half = (width - 80) / 2;
  const widest = Math.max(
    ...chart.series.map(
      (series) => 16 + 8 * series.name.length + 8 + 8 * legendRange(series).length,
    ),
  );
  return widest <= half ? 2 : 1;
}

/** A row's name in at most two lines of `most` characters, broken between words; what is over that is cut with "…". */
function nameLines(name: string, most: number): string[] {
  const cut = (text: string) =>
    text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text;
  if (name.length <= most) return [name];
  const at = name.lastIndexOf(" ", most);
  return at <= 0 ? [cut(name)] : [name.slice(0, at), cut(name.slice(at + 1))];
}

/** Where everything of a chart goes: its size, axis, rows' names and legend. */
function layout(chart: TableChart, options: ChartOptions) {
  const width = options.width ?? 480;
  const values = chart.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const unit = chart.series.length === 1 ? chart.series[0]?.unit : undefined;
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const step = niceStep(high - low);
  const top = Math.ceil(high / step) * step || step;
  const bottom = Math.floor(low / step) * step;
  const ticks: number[] = [];
  for (let tick = bottom; tick <= top + step / 2; tick += step)
    ticks.push(Math.round(tick * 1e6) / 1e6);
  const tickLabels = ticks.map((tick) => chartValueLabel(tick, unit));
  const left = 12 + 7.5 * Math.max(...tickLabels.map((label) => label.length));
  const plotRight = width - 8;
  const slot = (plotRight - left) / chart.labels.length;

  // Row names fit the room their rows give (8 units a character at 13 px, 8 between names): every row while that leaves
  // 8 characters or the longest name, else every second, third… row.
  const longest = Math.min(14, Math.max(...chart.labels.map((label) => label.length)));
  let every = 1;
  while (every < chart.labels.length && (slot * every - 8) / 8 < Math.min(8, longest)) every++;
  const fits = Math.max(3, Math.floor((slot * every - 8) / 8));
  const names = chart.labels.map((label, row) => (row % every === 0 ? nameLines(label, fits) : []));
  const secondLine = names.some((lines) => lines.length > 1) ? 15 : 0;

  const columns = legendColumns(chart, width);
  const legend = chart.series.length > 1 ? 24 * Math.ceil(chart.series.length / columns) : 0;
  const height = options.height ?? 220 + secondLine + legend;
  return {
    width,
    height,
    top,
    bottom,
    ticks,
    tickLabels,
    left,
    plotRight,
    plotBottom: height - 28 - secondLine - legend,
    slot,
    names,
    secondLine,
    columns,
  };
}

/** The chart's size before it draws (its proportions, for the room it reserves). */
export function chartSize(
  chart: TableChart,
  options: ChartOptions = {},
): { width: number; height: number } {
  const { width, height } = layout(chart, options);
  return { width, height };
}

/** The chart as SVG text. */
export function chartSvg(
  chart: TableChart,
  colors: ChartColors,
  options: ChartOptions = {},
): string {
  const {
    width,
    height,
    top,
    bottom,
    ticks,
    tickLabels,
    left,
    plotRight,
    plotBottom,
    slot,
    names,
    secondLine,
    columns,
  } = layout(chart, options);
  const plotTop = 12;
  const y = (value: number) =>
    plotBottom - ((value - bottom) / (top - bottom)) * (plotBottom - plotTop);
  const x = (index: number) => left + slot * (index + 0.5);
  const color = (index: number) => colors.series[index % colors.series.length] ?? colors.text;
  const parts: string[] = [];
  let delay = 0;

  parts.push(`<g class="vc-grid">`);
  for (const [index, tick] of ticks.entries()) {
    const at = y(tick).toFixed(1);
    parts.push(
      `<line x1="${left}" x2="${plotRight}" y1="${at}" y2="${at}" style="stroke:${colors.grid}" stroke-width="1"${tick === 0 ? "" : ' stroke-dasharray="2 3"'}/>`,
    );
    parts.push(
      `<text class="vc-axis" style="--d:0;fill:${colors.muted}" x="${left - 6}" y="${at}" dy="0.32em" text-anchor="end">${escapeXml(tickLabels[index] ?? "")}</text>`,
    );
  }
  parts.push("</g>");
  delay = 150;

  const count = chart.labels.length * chart.series.length;
  const stagger = Math.min(70, 900 / Math.max(1, count));
  if (chart.kind === "bar") {
    const groupWidth = slot * 0.72;
    const barWidth = groupWidth / chart.series.length;
    for (let row = 0; row < chart.labels.length; row++) {
      for (const [index, series] of chart.series.entries()) {
        const value = series.values[row];
        if (value === null || value === undefined) continue;
        const x0 = x(row) - groupWidth / 2 + barWidth * index;
        const y0 = Math.min(y(value), y(0));
        const h = Math.abs(y(value) - y(0));
        parts.push(
          `<rect class="vc-bar" style="--d:${Math.round(delay)};fill:${color(index)}" x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${Math.max(1, barWidth - 2).toFixed(1)}" height="${Math.max(0.5, h).toFixed(1)}" rx="2"><title>${escapeXml(`${chart.labels[row]} · ${series.name}: ${chartValueLabel(value, series.unit)}`)}</title></rect>`,
        );
        delay += stagger;
      }
    }
  } else {
    for (const [index, series] of chart.series.entries()) {
      const points = series.values
        .map((value, row) =>
          value === null ? null : `${x(row).toFixed(1)},${y(value).toFixed(1)}`,
        )
        .filter((point): point is string => point !== null);
      parts.push(
        `<polyline class="vc-line" style="--d:${Math.round(delay)};stroke:${color(index)}" pathLength="1" points="${points.join(" ")}" fill="none" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`,
      );
      for (const [row, value] of series.values.entries()) {
        if (value === null) continue;
        parts.push(
          `<circle class="vc-dot" style="--d:${Math.round(delay + 600 * ((row + 1) / series.values.length))};fill:${color(index)}" cx="${x(row).toFixed(1)}" cy="${y(value).toFixed(1)}" r="3"><title>${escapeXml(`${chart.labels[row]} · ${series.name}: ${chartValueLabel(value, series.unit)}`)}</title></circle>`,
        );
      }
      delay += 250;
    }
    delay += 400;
  }

  for (const [row, lines] of names.entries()) {
    for (const [line, words] of lines.entries()) {
      parts.push(
        `<text class="vc-axis" style="--d:${Math.round(delay)};fill:${colors.muted}" x="${x(row).toFixed(1)}" y="${plotBottom + 18 + 15 * line}" text-anchor="middle">${escapeXml(words)}</text>`,
      );
    }
  }
  delay += 150;

  if (chart.series.length > 1) {
    for (const [index, series] of chart.series.entries()) {
      const column = index % columns;
      const line = Math.floor(index / columns);
      const lx = left + column * ((plotRight - left) / columns);
      const ly = plotBottom + 40 + secondLine + line * 24;
      const range = legendRange(series);
      parts.push(
        `<g class="vc-key" style="--d:${Math.round(delay)}"><rect x="${lx}" y="${ly - 9}" width="10" height="10" rx="2" style="fill:${color(index)}"/><text x="${lx + 16}" y="${ly}" style="fill:${colors.text}">${escapeXml(series.name)}</text></g>`,
      );
      parts.push(
        `<text class="vc-val" style="--d:${Math.round(delay + 120)};fill:${colors.muted}" x="${lx + 16 + 8 * series.name.length + 8}" y="${ly}">${escapeXml(range)}</text>`,
      );
      delay += 180;
    }
  }

  const label = `Chart: ${chart.series.map((s) => s.name).join(", ")} by ${chart.labels.length} rows`;
  const style = options.staged ? `<style>${chartStageCss(options.elapsedMs ?? 0)}</style>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" class="vc" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(label)}" font-family="${escapeXml(colors.font)}" font-size="13">${style}${parts.join("")}</svg>`;
}

/**
 * The chart's build-up as CSS: gridlines fade in alone, bars grow from the baseline one by one, a line draws along x,
 * then axis labels and legend rows. `elapsedMs` moves every delay back (a chart drawn again mid-build goes on).
 */
export function chartStageCss(elapsedMs: number, scope = ""): string {
  const at = (name: string) => `${scope}${name}`;
  const delay = `animation-delay:calc(var(--d) * 1ms - ${Math.max(0, Math.round(elapsedMs))}ms)`;
  return (
    "@keyframes vc-fade{from{opacity:0}to{opacity:1}}" +
    "@keyframes vc-grow{from{transform:scaleY(0);transform-box:fill-box;transform-origin:bottom}to{transform:none;transform-box:fill-box;transform-origin:bottom}}" +
    "@keyframes vc-draw{0%{stroke-dasharray:1 1;stroke-dashoffset:1}99.9%{stroke-dasharray:1 1;stroke-dashoffset:0}100%{stroke-dasharray:none;stroke-dashoffset:0}}" +
    `${at(".vc-grid")}{animation:vc-fade .35s ease-out both}` +
    `${at(".vc-bar")}{animation:vc-grow .45s cubic-bezier(.2,.8,.2,1) both;${delay}}` +
    `${at(".vc-line")}{animation:vc-draw .9s ease-in-out both;${delay}}` +
    `${at(".vc-dot")},${at(".vc-axis")},${at(".vc-key")},${at(".vc-val")}{animation:vc-fade .3s ease-out both;${delay}}` +
    "@media (prefers-reduced-motion:reduce){*{animation:none!important}}"
  );
}
