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

/** `hex` (`#rrggbb`) at `alpha`; any other colour as it is. */
export function translucent(hex: string, alpha: number): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) return hex;
  const [r, g, b] = match.slice(1).map((part) => Number.parseInt(part, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

let mode: ThemeMode = "dark";

/** Light or dark: the status bar's words and the frosted surfaces follow it. */
export const themeMode = (): ThemeMode => mode;

/** Takes a theme for the styles made from now on (`themeBoot.ts`, before the screens load). */
export function applyTheme(theme: {
  readonly mode: ThemeMode;
  readonly colors: Colors;
  readonly web?: Readonly<Record<string, string>>;
}): void {
  Object.assign(colors, theme.colors);
  mode = theme.mode;
  takeWebLook(theme.web);
}

let web: Readonly<Record<string, string>> | null = null;

/** The theme's colours for the app's web views (`NativeTheme.web`); none: they take the phone's own colours. */
export function takeWebLook(next: Readonly<Record<string, string>> | undefined): void {
  web = next ?? null;
}

/** Whether the theme shown came with its web views' colours (one kept before them did not). */
export const hasWebLook = (): boolean => web !== null;

/**
 * Code's colours before a theme with its own was kept (a new install, a theme kept before them): the web app's default
 * Tern themes' (`styles/themes.css`, GitHub's own), dark or light, so code is coloured from the first start.
 */
const FIRST_CODE: Readonly<Record<ThemeMode, Readonly<Record<string, string>>>> = {
  dark: {
    "--syn-keyword": "#ff7b72",
    "--syn-string": "#a5d6ff",
    "--syn-number": "#79c0ff",
    "--syn-comment": "#9198a1",
    "--syn-function": "#d2a8ff",
    "--syn-type": "#d2a8ff",
    "--syn-property": "#7ee787",
    "--syn-variable": "#ffa657",
    "--syn-operator": "#ff7b72",
  },
  light: {
    "--syn-keyword": "#cf222e",
    "--syn-string": "#0a3069",
    "--syn-number": "#0550ae",
    "--syn-comment": "#59636e",
    "--syn-function": "#6639ba",
    "--syn-type": "#6639ba",
    "--syn-property": "#0550ae",
    "--syn-variable": "#953800",
    "--syn-operator": "#cf222e",
  },
};

/**
 * The colours a web view in the app (a tool step's view) draws with: CSS custom properties by the names its stylesheets
 * read. The theme's own when kept, else the nearest of the phone's colours and the default themes' code colours.
 */
export function webLook(): Readonly<Record<string, string>> {
  return (
    web ?? {
      "--fg": colors.text,
      "--fg-muted": colors.muted,
      "--fg-faint": colors.muted,
      "--accent": colors.accent,
      "--warn": colors.warning,
      "--err": colors.danger,
      "--bad-ink": colors.danger,
      "--border": colors.border,
      "--bg-raised": colors.surface,
      "--panel": colors.background,
      "--t1": colors.text,
      "--t2": colors.muted,
      "--t3": colors.muted,
      "--l2": colors.border,
      "--l3": colors.border,
      "--live": colors.accent,
      ...FIRST_CODE[mode],
    }
  );
}
