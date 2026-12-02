/**
 * The app's colours: the theme picked in the look every device shares (Settings → App in the web app), read from the
 * web app's own stylesheet (`themeCss.ts`) and kept on the phone (`themeBoot.ts`). Screens read them as their styles
 * are made, as each module loads, so `themeBoot.ts` sets them before any screen loads; a new theme takes a reload.
 */
export interface Colors {
  /** Behind everything: the chat, the lists (the web app's `--panel`). */
  background: string;
  /** Cards, the message box, raised rows (`--card`). */
  surface: string;
  /** Lines between things (`--l3`). */
  border: string;
  text: string;
  /** Secondary words (`--t3`). */
  muted: string;
  accent: string;
  /** Words on an accent fill. */
  onAccent: string;
  danger: string;
  /** A chat that waits for you (`--warn-ink`). */
  warning: string;
}

export type ThemeMode = "dark" | "light";

/** Before any theme was kept: the app's first look. */
const FIRST: Colors = {
  background: "#14171c",
  surface: "#1d2128",
  border: "#2c323c",
  text: "#d7dce4",
  muted: "#8b93a1",
  accent: "#c98a1a",
  onAccent: "#14171c",
  danger: "#e5766b",
  warning: "#e2a83b",
};

export const colors: Colors = { ...FIRST };

let mode: ThemeMode = "dark";

/** Light or dark: the status bar's words and the frosted surfaces follow it. */
export const themeMode = (): ThemeMode => mode;

/** Takes a theme for the styles made from now on (`themeBoot.ts`, before the screens load). */
export function applyTheme(theme: { readonly mode: ThemeMode; readonly colors: Colors }): void {
  Object.assign(colors, theme.colors);
  mode = theme.mode;
}
