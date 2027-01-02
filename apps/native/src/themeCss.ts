/**
 * The web app's themes, read from its own stylesheet as the server serves it: each theme is a block
 * `[data-theme=<id>]{…}` of colour tokens (Tern's two written by hand, the palette themes made from `palettes.ts`),
 * with `color-scheme` saying light or dark. The phone takes the block of the theme the shared look picks and maps its
 * tokens onto its own colours, so it always matches the web app the server runs.
 */
import type { AppLookValues } from "@omp-app/contracts";
import { contrast, parseHex } from "../../ui/src/theme/derive";
import type { Colors, ThemeMode } from "./theme";

export interface NativeTheme {
  readonly mode: ThemeMode;
  readonly colors: Colors;
  /**
   * The theme's colours for the app's web views (a tool step's view, a figure): CSS custom properties by the names their
   * stylesheets read (`--fg`, `--err`, the code colours `--syn-*`, …), as the theme writes them. A theme an older app
   * kept has fewer, or none (`webWhole`).
   */
  readonly web?: Readonly<Record<string, string>>;
}

const SYNTAX = [
  "keyword",
  "string",
  "number",
  "comment",
  "function",
  "type",
  "property",
  "variable",
  "operator",
];

/** Each name a web view reads, and the theme's tokens it is taken from, the first one the theme has (the web app's own). */
const WEB_TOKENS: readonly (readonly [string, readonly string[]])[] = [
  ["--fg", ["--t1"]],
  ["--fg-muted", ["--t2", "--t3"]],
  ["--fg-faint", ["--t3"]],
  ["--accent", ["--accent-ink", "--accent"]],
  ["--ok", ["--ok-ink"]],
  ["--warn", ["--warn-ink"]],
  ["--err", ["--bad-ink"]],
  ["--ok-ink", ["--ok-ink"]],
  ["--bad-ink", ["--bad-ink"]],
  ["--border", ["--l2", "--l3"]],
  ["--bg-raised", ["--card"]],
  ["--bg-inset", ["--code-bg"]],
  ["--panel", ["--panel"]],
  // The web app's own tokens too, for the code that reads them rather than the names above: the chart under a table
  // (`WEB_CHART_COLORS`) drew its labels with `--t1` and `--t3`, unset here, so in black on a dark chat (2026-12-20).
  ["--t1", ["--t1"]],
  ["--t2", ["--t2", "--t3"]],
  ["--t3", ["--t3"]],
  ["--l2", ["--l2", "--l3"]],
  ["--l3", ["--l3", "--l2"]],
  ["--live", ["--live"]],
  ...SYNTAX.map((kind) => [`--syn-${kind}`, [`--syn-${kind}`]] as const),
];

/** Whether a theme has every colour the web views read now: one an older app kept lacks the names added since. */
export const webWhole = (web: Readonly<Record<string, string>>): boolean =>
  WEB_TOKENS.every(([name]) => web[name] !== undefined);

function webTokens(tokens: Record<string, string>): Record<string, string> {
  const web: Record<string, string> = {};
  for (const [name, from] of WEB_TOKENS) {
    const value = from.map((each) => tokens[each]).find((each) => each !== undefined);
    if (value !== undefined) web[name] = value;
  }
  return web;
}

const escaped = (id: string): string => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A theme's block as name → value (`--t1` → `#ededed`, `color-scheme` → `dark`); null when the sheet has none. */
export function themeTokensIn(css: string, id: string): Record<string, string> | null {
  const found = new RegExp(`\\[data-theme=["']?${escaped(id)}["']?\\]\\s*\\{([^}]*)\\}`).exec(css);
  if (found === null) return null;
  const tokens: Record<string, string> = {};
  for (const part of (found[1] ?? "").split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (name !== "" && value !== "") tokens[name] = value;
  }
  return tokens;
}

/** A colour as React Native draws it: hex as it is, `rgb()` in either syntax as `rgba(r, g, b, a)`; null otherwise. */
export function nativeColor(value: string | undefined): string | null {
  if (value === undefined) return null;
  const text = value.trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text)) return text.toLowerCase();
  const rgb = /^rgba?\(([^)]*)\)$/i.exec(text);
  if (rgb === null) return null;
  const parts = (rgb[1] ?? "").split(/[\s,/]+/).filter((part) => part !== "");
  if (parts.length < 3) return null;
  const channel = (part: string): number =>
    part.endsWith("%") ? (Number.parseFloat(part) / 100) * 255 : Number.parseFloat(part);
  const [r, g, b] = parts.slice(0, 3).map(channel);
  const a =
    parts[3] === undefined
      ? 1
      : parts[3].endsWith("%")
        ? Number.parseFloat(parts[3]) / 100
        : Number.parseFloat(parts[3]);
  if ([r, g, b, a].some((n) => n === undefined || Number.isNaN(n))) return null;
  return `rgba(${Math.round(r as number)}, ${Math.round(g as number)}, ${Math.round(b as number)}, ${a})`;
}

/** Words on an accent fill: white where it reads (3:1, as the web app's controls), else the theme's darkest. */
function onAccent(accent: string, page: string): string {
  const six = /^#[0-9a-f]{6}/i.exec(accent)?.[0];
  if (six === undefined) return "#ffffff";
  return contrast(parseHex("#ffffff"), parseHex(six)) >= 3 ? "#ffffff" : page;
}

/** The phone's colours from a theme's tokens; null when a colour it needs is missing or unreadable. */
export function nativeTheme(tokens: Record<string, string> | null): NativeTheme | null {
  if (tokens === null) return null;
  const pick = (name: string): string | null => nativeColor(tokens[name]);
  const background = pick("--panel");
  const surface = pick("--card");
  const border = pick("--l3");
  const text = pick("--t1");
  const muted = pick("--t3");
  const accent = pick("--accent");
  const page = pick("--page");
  const danger = pick("--bad-ink");
  const warning = pick("--warn-ink");
  if (
    background === null ||
    surface === null ||
    border === null ||
    text === null ||
    muted === null ||
    accent === null ||
    page === null ||
    danger === null ||
    warning === null
  )
    return null;
  return {
    mode: tokens["color-scheme"] === "light" ? "light" : "dark",
    colors: {
      background,
      surface,
      border,
      text,
      muted,
      accent,
      onAccent: onAccent(accent, page),
      danger,
      warning,
    },
    web: webTokens(tokens),
  };
}

/**
 * The theme the shared look shows on a phone in the system's `scheme`: the light or the dark theme it keeps, by its
 * mode (the system's, light or dark; the app's own default dark when the look leaves it out), Tern's when it names none.
 */
export function chosenTheme(look: AppLookValues, scheme: ThemeMode): string {
  const mode = look.themeMode === "system" ? scheme : (look.themeMode ?? "dark");
  return mode === "light" ? (look.themeLight ?? "tern-light") : (look.themeDark ?? "tern-dark");
}

/**
 * The block of theme `id` out of the stylesheets the web app's page on the server links; null when none has it. The last
 * one is read first: the app's own comes after its packages' (one that took the first found no theme from the day those
 * got a stylesheet of their own, and no change of the look reached the phone).
 */
export async function themeTokens(
  origin: string,
  id: string,
): Promise<Record<string, string> | null> {
  const text = async (path: string) => (await fetch(new URL(path, `${origin}/`).toString())).text();
  const page = await text("/");
  const sheets = [...page.matchAll(/href="(\/?assets\/[^"]+\.css)"/g)].map(([, path]) => path);
  if (sheets.length === 0) throw new Error("The server's page contains no style sheet.");
  for (const path of sheets.reverse()) {
    const tokens = themeTokensIn(await text(path as string), id);
    if (tokens !== null) return tokens;
  }
  return null;
}
