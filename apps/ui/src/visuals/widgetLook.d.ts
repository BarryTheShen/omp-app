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
/** The theme as the page has it now. */
export declare function readTheme(root?: HTMLElement): WidgetTheme;
/** The variables' block: rewritten in place when the theme changes. */
export declare function themeVars(theme: WidgetTheme): string;
/** The base stylesheet: the page on the chat's background and native-looking controls in the theme's colours. */
export declare const WIDGET_BASE = "html,body{background:transparent!important}\n:where(body){margin:0;color:var(--omp-fg);font:14px/1.45 system-ui,-apple-system,\"Segoe UI\",sans-serif;accent-color:var(--omp-accent)}\n:where(*){scrollbar-width:thin;scrollbar-color:var(--omp-border) transparent}\n::-webkit-scrollbar{width:8px;height:8px;background:transparent}\n::-webkit-scrollbar-thumb{background:var(--omp-border);border-radius:4px}\n:where(input:not([type]),input[type=text],input[type=number],input[type=search],input[type=email],input[type=url],textarea,select){box-sizing:border-box;padding:5px 8px;border:1px solid var(--omp-border);border-radius:8px;background:var(--omp-raised);color:var(--omp-fg);font:inherit}\n:where(input,textarea,select):focus-visible{outline:2px solid var(--omp-accent);outline-offset:1px}\n:where(button){padding:5px 12px;border:1px solid var(--omp-border);border-radius:8px;background:var(--omp-raised);color:var(--omp-fg);font:inherit;cursor:pointer}\n:where(button):hover{border-color:var(--omp-muted)}\n:where(button[aria-pressed=true],button.on,button.active){border-color:var(--omp-accent);color:var(--omp-accent)}\n:where(input[type=range]){accent-color:var(--omp-accent);cursor:pointer}\n:where(label,small,figcaption,.muted){color:var(--omp-muted)}\n:where(output,[data-value]){display:inline-block;min-width:7ch;font-variant-numeric:tabular-nums;color:var(--omp-fg)}\n:where(body){font-variant-numeric:tabular-nums}";
/** What goes before the widget's own document: the theme, the base stylesheet, the theme listener and the kit. */
export declare function widgetHead(theme: WidgetTheme): string;
