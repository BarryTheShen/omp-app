import { WIDGET_KIT, WIDGET_KIT_STYLE } from "./widgetKit";

/**
 * How a ` ```widget ` looks inside its frame (WIDGETS-PLAN.md, module 1): on the chat's own background, with no box of
 * its own, and its plain controls (sliders, fields, buttons, checkboxes, scroll bars) dressed in the app's theme, so a
 * widget reads as part of the app without its author styling anything. Everything here is in `:where()`, which has no
 * specificity: a widget's own styles win. Only the page's background is forced transparent, the box the owner asked
 * gone (2026-12-10). The colours are CSS variables in their own `<style id="omp-vars">`, which the app rewrites when the
 * theme changes.
 */

/** The app's colours a widget is drawn with, and whether the app is light or dark. */
export interface WidgetTheme {
  readonly scheme: "light" | "dark";
  readonly fg: string;
  readonly muted: string;
  readonly accent: string;
  readonly border: string;
  readonly raised: string;
  readonly inset: string;
}

/** The app's variables each colour comes from (`styles/index.css`). */
const SOURCES = {
  fg: "--fg",
  muted: "--fg-muted",
  accent: "--accent",
  border: "--border",
  raised: "--bg-raised",
  inset: "--bg-inset",
} as const;

/** The theme as the page has it now. */
export function readTheme(root: HTMLElement = document.documentElement): WidgetTheme {
  const style = getComputedStyle(root);
  const value = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const scheme =
    style.colorScheme.includes("dark") || root.classList.contains("dark") ? "dark" : "light";
  return {
    scheme,
    fg: value(SOURCES.fg, scheme === "dark" ? "#d7dce4" : "#1d2026"),
    muted: value(SOURCES.muted, "#8b93a1"),
    accent: value(SOURCES.accent, "#5b8def"),
    border: value(SOURCES.border, scheme === "dark" ? "#2c313a" : "#d9dce1"),
    raised: value(SOURCES.raised, scheme === "dark" ? "#1c2027" : "#ffffff"),
    inset: value(SOURCES.inset, scheme === "dark" ? "#14171c" : "#f4f5f7"),
  };
}

/** A colour as a CSS value: what the theme holds, or nothing at all if it could break out of the declaration. */
const safe = (colour: string): string => (/[;{}<>]/.test(colour) ? "transparent" : colour);

/** The variables' block: rewritten in place when the theme changes. */
export function themeVars(theme: WidgetTheme): string {
  return `:root{color-scheme:${theme.scheme};--omp-fg:${safe(theme.fg)};--omp-muted:${safe(theme.muted)};--omp-accent:${safe(theme.accent)};--omp-border:${safe(theme.border)};--omp-raised:${safe(theme.raised)};--omp-bg:${safe(theme.inset)}}`;
}

/** The base stylesheet: the page on the chat's background and native-looking controls in the theme's colours. */
export const WIDGET_BASE = `html,body{background:transparent!important}
:where(body){margin:0;color:var(--omp-fg);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;accent-color:var(--omp-accent)}
:where(*){scrollbar-width:thin;scrollbar-color:var(--omp-border) transparent}
::-webkit-scrollbar{width:8px;height:8px;background:transparent}
::-webkit-scrollbar-thumb{background:var(--omp-border);border-radius:4px}
:where(input:not([type]),input[type=text],input[type=number],input[type=search],input[type=email],input[type=url],textarea,select){box-sizing:border-box;padding:5px 8px;border:1px solid var(--omp-border);border-radius:8px;background:var(--omp-raised);color:var(--omp-fg);font:inherit}
:where(input,textarea,select):focus-visible{outline:2px solid var(--omp-accent);outline-offset:1px}
:where(button){padding:5px 12px;border:1px solid var(--omp-border);border-radius:8px;background:var(--omp-raised);color:var(--omp-fg);font:inherit;cursor:pointer}
:where(button):hover{border-color:var(--omp-muted)}
:where(button[aria-pressed=true],button.on,button.active){border-color:var(--omp-accent);color:var(--omp-accent)}
:where(input[type=range]){accent-color:var(--omp-accent);cursor:pointer}
:where(label,small,figcaption,.muted){color:var(--omp-muted)}
:where(output,[data-value]){display:inline-block;min-width:7ch;font-variant-numeric:tabular-nums;color:var(--omp-fg)}
:where(body){font-variant-numeric:tabular-nums}`;

/**
 * Listens in the frame for the app's new colours (`widget-theme`), so a theme change reaches a running widget, and tells
 * the widget (`omp-theme`: the kit's canvases redraw on it).
 */
const THEME_LISTENER = `<script>addEventListener("message",function(e){if(e.source===parent&&e.data&&e.data.kind==="widget-theme"){var s=document.getElementById("omp-vars");if(s)s.textContent=e.data.css;dispatchEvent(new Event("omp-theme"))}})</script>`;

/** What goes before the widget's own document: the theme, the base stylesheet, the theme listener and the kit. */
export function widgetHead(theme: WidgetTheme): string {
  return `<style id="omp-vars">${themeVars(theme)}</style><style>${WIDGET_BASE}\n${WIDGET_KIT_STYLE}</style>${THEME_LISTENER}${WIDGET_KIT}`;
}
