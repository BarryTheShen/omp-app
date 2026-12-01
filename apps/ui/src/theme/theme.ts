import { useSyncExternalStore } from "react";
import { lookChanged } from "../look/changes";
import { PALETTES } from "./palettes";

/** A look: a block of `src/styles/themes.css`, named by its id. */
export interface ThemeInfo {
  readonly id: string;
  readonly name: string;
  readonly family: string;
  readonly mode: "dark" | "light";
}

/** Every look: Tern's two, then the palette themes (`palettes.ts`). */
export const THEMES: readonly ThemeInfo[] = [
  { id: "tern-dark", name: "Tern Dark", family: "Tern", mode: "dark" },
  { id: "tern-light", name: "Tern Light", family: "Tern", mode: "light" },
  ...PALETTES.map(({ id, name, family, mode }) => ({ id, name, family, mode })),
];

const byId = new Map(THEMES.map((theme) => [theme.id, theme]));

/** A theme's id, or "system": the light or the dark theme kept for the system's own mode. */
export type ThemeChoice = string;

/**
 * index.html's boot script reads the same keys, so the first paint already has the chosen theme: the choice, the mode of
 * a chosen theme (for Tailwind's `dark`), and the light and the dark theme "system" follows.
 */
const CHOICE_KEY = "omp-app.ui.theme";
const MODE_KEY = "omp-app.ui.theme.mode";
const SYSTEM_KEYS = { light: "omp-app.ui.theme.light", dark: "omp-app.ui.theme.dark" } as const;
const DEFAULT_CHOICE: ThemeChoice = "tern-dark";
const SYSTEM_DEFAULTS = { light: "tern-light", dark: "tern-dark" } as const;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be off; the choice then lasts until the page is closed.
  }
}

const isChoice = (value: string | null): value is ThemeChoice =>
  value === "system" || (value !== null && byId.has(value));

/** The theme "system" uses for a mode: the one kept for it, if it is a theme of that mode. */
function systemTheme(mode: "light" | "dark"): ThemeInfo {
  const kept = byId.get(read(SYSTEM_KEYS[mode]) ?? "");
  return kept?.mode === mode ? kept : (byId.get(SYSTEM_DEFAULTS[mode]) as ThemeInfo);
}

const systemLight = (): MediaQueryList => window.matchMedia("(prefers-color-scheme: light)");

let choice: ThemeChoice = DEFAULT_CHOICE;
const listeners = new Set<() => void>();

function resolved(): ThemeInfo {
  if (choice === "system") return systemTheme(systemLight().matches ? "light" : "dark");
  return byId.get(choice) ?? (byId.get(DEFAULT_CHOICE) as ThemeInfo);
}

function apply(): void {
  const theme = resolved();
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  root.classList.toggle("dark", theme.mode === "dark");
}

function changed(): void {
  apply();
  for (const listener of listeners) listener();
}

/** Picks a theme, or "system". It applies at once, here and in the app's other windows, and is kept for the next visit. */
export function setThemeChoice(next: ThemeChoice): void {
  write(CHOICE_KEY, next);
  const theme = byId.get(next);
  if (theme !== undefined) write(MODE_KEY, theme.mode);
  choice = next;
  changed();
  lookChanged();
}

/** Keeps `id` as the theme "system" uses for that theme's mode. */
export function setSystemTheme(id: string): void {
  const theme = byId.get(id);
  if (theme === undefined) return;
  write(SYSTEM_KEYS[theme.mode], id);
  changed();
  lookChanged();
}

/**
 * Picks a theme from the gallery or the palette: it becomes the kept theme of its mode. It shows at once, unless the
 * choice follows the system and the system is in the other mode: then it shows when the system turns to its mode.
 */
export function pickTheme(id: string): void {
  const theme = byId.get(id);
  if (theme === undefined) return;
  write(SYSTEM_KEYS[theme.mode], id);
  if (choice === "system") {
    changed();
    lookChanged();
  } else {
    setThemeChoice(id);
  }
}

/** The theme part of the look (`look/sync.ts`): light, dark or the system's, and the theme each mode shows. */
export interface ThemeLook {
  readonly mode: "system" | "light" | "dark";
  readonly light: string;
  readonly dark: string;
}

/** The theme part of the look as this page has it. */
export function readThemeLook(): ThemeLook {
  const chosen = choice === "system" ? undefined : byId.get(choice);
  const of = (mode: "light" | "dark"): string =>
    chosen?.mode === mode ? chosen.id : systemTheme(mode).id;
  return { mode: chosen?.mode ?? "system", light: of("light"), dark: of("dark") };
}

/** Takes the look for every device's theme part (V258): kept here and shown, not heard as a change made here. */
export function writeThemeLook(look: Partial<ThemeLook>): void {
  for (const mode of ["light", "dark"] as const) {
    const id = look[mode];
    if (id !== undefined && byId.get(id)?.mode === mode) write(SYSTEM_KEYS[mode], id);
  }
  // The app's own default when the look leaves it out: dark (`DEFAULT_CHOICE`).
  const mode = look.mode ?? "dark";
  const next = mode === "system" ? "system" : systemTheme(mode).id;
  write(CHOICE_KEY, next);
  if (mode !== "system") write(MODE_KEY, mode);
  choice = next;
  changed();
}

/** What the one-click switch and a phone's menu offer: follow the system, or the kept light or dark theme. */
export type ThemeMode = "system" | "light" | "dark";

export function setThemeMode(mode: ThemeMode): void {
  setThemeChoice(mode === "system" ? "system" : systemTheme(mode).id);
}

/** Applies the kept choice, follows the system while the choice is "system", and follows changes made in other windows. */
export function startTheme(): void {
  const kept = read(CHOICE_KEY);
  choice = isChoice(kept) ? kept : DEFAULT_CHOICE;
  changed();
  systemLight().addEventListener("change", () => {
    if (choice === "system") changed();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === CHOICE_KEY) {
      const next = read(CHOICE_KEY);
      choice = isChoice(next) ? next : DEFAULT_CHOICE;
      changed();
    } else if (event.key === SYSTEM_KEYS.light || event.key === SYSTEM_KEYS.dark) {
      changed();
    }
  });
}

/** The mode the lite view's framing page asks for: the address's `theme`, then its `settings` (`lite/embed.ts`). */
let liteMode: "light" | "dark" | null = null;
/**
 * A theme chosen in the lite view itself, kept for every lite view in this browser (index.html's boot script reads the
 * same keys); null matches the framing app (or the system); `LITE_APP` matches the omp app's look.
 */
const LITE_KEY = "omp-app.lite.theme";
const LITE_MODE_KEY = "omp-app.lite.theme.mode";
/**
 * "Match omp app" (#144): the lite view shows the theme of the look kept on the server for every device (`look/sync.ts`)
 * and follows it. The theme it showed last is kept (`LITE_APP_THEME_KEY`, its mode in `LITE_MODE_KEY`) for the boot
 * script's first paint, before the server's look comes.
 */
export const LITE_APP = "app";
const LITE_APP_THEME_KEY = "omp-app.lite.theme.app";
let liteOwn: string | null = null;
/** The theme part of the omp app's look, as last heard from the server; null until it came. */
let liteApp: ThemeLook | null = null;

function readLiteOwn(): string | null {
  const kept = read(LITE_KEY);
  return kept === LITE_APP || (kept !== null && byId.has(kept)) ? kept : null;
}

/** The theme a look shows now: the one kept for its mode, or for the system's when it follows the system. */
function lookTheme(look: ThemeLook): string {
  const mode = look.mode === "system" ? (systemLight().matches ? "light" : "dark") : look.mode;
  const id = look[mode];
  return byId.get(id)?.mode === mode ? id : SYSTEM_DEFAULTS[mode];
}

/**
 * The lite view's choice in force: its own theme; the omp app's (as heard, else as shown last); else the framing
 * page's mode, else the system's.
 */
function liteChoice(): ThemeChoice {
  if (liteOwn === LITE_APP) {
    if (liteApp !== null) return lookTheme(liteApp);
    const shown = read(LITE_APP_THEME_KEY);
    if (shown !== null && byId.has(shown)) return shown;
  } else if (liteOwn !== null) return liteOwn;
  return liteMode === null ? "system" : systemTheme(liteMode).id;
}

/** Works out the lite view's theme again and shows it; under "Match omp app", keeps it for the next first paint. */
function liteChanged(): void {
  choice = liteChoice();
  const theme = byId.get(choice);
  if (liteOwn === LITE_APP && liteApp !== null && theme !== undefined) {
    write(LITE_APP_THEME_KEY, theme.id);
    write(LITE_MODE_KEY, theme.mode);
  }
  changed();
}

/**
 * The lite view's theme (#2843): a theme chosen in it, else the light or the dark theme kept for the mode the page
 * that frames it asks for, else for the system's mode. The full app's choice, in the same storage, stays as it is. The
 * kept light and dark themes and the lite view's own choice, changed in another window, show here too.
 */
export function startLiteTheme(mode: "light" | "dark" | null): void {
  liteOwn = readLiteOwn();
  setLiteThemeMode(mode);
  systemLight().addEventListener("change", () => {
    if (choice === "system" || (liteOwn === LITE_APP && liteApp?.mode === "system")) liteChanged();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === LITE_KEY) liteOwn = readLiteOwn();
    else if (event.key !== SYSTEM_KEYS.light && event.key !== SYSTEM_KEYS.dark) return;
    liteChanged();
  });
}

/** The framing page asks the lite view for another mode, or (`null`) the system's. */
export function setLiteThemeMode(mode: "light" | "dark" | null): void {
  liteMode = mode;
  liteChanged();
}

/** The omp app's look came from the server (`look/sync.ts` `followAppLook`): shown under "Match omp app". */
export function setLiteAppLook(look: ThemeLook): void {
  liteApp = look;
  if (liteOwn === LITE_APP) liteChanged();
}

/**
 * Chooses the lite view's own theme, `LITE_APP` to match the omp app, or (`null`) to match the framing app again;
 * kept in this browser.
 */
export function setLiteTheme(id: string | null): void {
  const theme = id === null ? undefined : byId.get(id);
  const app = id === LITE_APP;
  try {
    if (app) {
      localStorage.setItem(LITE_KEY, LITE_APP);
    } else if (theme === undefined) {
      localStorage.removeItem(LITE_KEY);
      localStorage.removeItem(LITE_MODE_KEY);
    } else {
      localStorage.setItem(LITE_KEY, theme.id);
      localStorage.setItem(LITE_MODE_KEY, theme.mode);
    }
  } catch {
    // Storage can be off; the choice then lasts until the page is closed.
  }
  liteOwn = app ? LITE_APP : (theme?.id ?? null);
  liteChanged();
}

/** The lite view's own theme; null while it matches the framing app. */
export const liteTheme = (): string | null => liteOwn;

/** The lite view's own theme, kept current; null while it matches the framing app. */
export function useLiteTheme(): string | null {
  return useSyncExternalStore(subscribe, liteTheme);
}

/** The theme the page shows now. */
export function useShownTheme(): ThemeInfo {
  return useSyncExternalStore(subscribe, resolved);
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(subscribe, () => choice);
}

/** Where the one-click switch stands: following the system, or a light or a dark theme. */
export function useThemeMode(): ThemeMode {
  const kept = useThemeChoice();
  return kept === "system" ? "system" : (byId.get(kept)?.mode ?? "dark");
}

/** The themes "system" follows, light and dark. */
export function useSystemThemes(): { readonly light: ThemeInfo; readonly dark: ThemeInfo } {
  const light = useSyncExternalStore(subscribe, () => systemTheme("light"));
  const dark = useSyncExternalStore(subscribe, () => systemTheme("dark"));
  return { light, dark };
}
