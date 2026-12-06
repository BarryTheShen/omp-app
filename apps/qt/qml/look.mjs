// The look every device shares (`A1.appLookStore`, the web's look/sync.ts) as the theme and style this app shows: the
// web's `writeThemeLook` then `resolved()` (theme/theme.ts), and its `setStyle` (theme/style.ts), for a device that
// keeps no look of its own. Held to the web by tools/look.test.ts, which runs theme.ts and style.ts themselves.

const DEFAULTS = { light: "tern-light", dark: "tern-dark" };

/**
 * The theme for `look` (its `themeMode`, `themeLight`, `themeDark`; any left out): a mode left out is dark; a mode's
 * theme is the look's if it is a theme of that mode (`themes`, by id, each with its `mode`), else Tern's; "system"
 * follows the system's scheme (`systemLight`).
 */
export function themeOf(look, systemLight, themes) {
  const of = (mode) => {
    const id = mode === "light" ? look.themeLight : look.themeDark;
    // biome-ignore lint/suspicious/noPrototypeBuiltins: QML's JavaScript engine has no Object.hasOwn
    const theme = typeof id === "string" && Object.prototype.hasOwnProperty.call(themes, id) ? themes[id] : undefined;
    return theme !== undefined && theme.mode === mode ? id : DEFAULTS[mode];
  };
  const mode = look.themeMode ?? "dark";
  if (mode === "system") return of(systemLight ? "light" : "dark");
  return of(mode === "light" ? "light" : "dark");
}

/** The style for `look`: its `style` when it is one of `styles` (by id), else Tern, the app's own. */
export function styleOf(look, styles) {
  const id = look.style;
  // biome-ignore lint/suspicious/noPrototypeBuiltins: QML's JavaScript engine has no Object.hasOwn
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(styles, id) ? id : "tern";
}

/** The look from the session's JSON; an empty or unreadable one is the app's defaults. */
export function readLook(json) {
  if (!json) return {};
  try {
    const look = JSON.parse(json);
    return look !== null && typeof look === "object" && !Array.isArray(look) ? look : {};
  } catch (error) {
    return {};
  }
}

/** The gallery's themes in the web's order (`theme.ts` THEMES: Tern's two, then the palettes), by id. */
export const GALLERY = [
  "tern-dark",
  "tern-light",
  "catppuccin-latte",
  "catppuccin-frappe",
  "catppuccin-macchiato",
  "catppuccin-mocha",
  "tokyo-night",
  "tokyo-night-storm",
  "tokyo-night-light",
  "rose-pine",
  "rose-pine-moon",
  "rose-pine-dawn",
  "nord",
  "nord-light",
  "gruvbox-dark",
  "gruvbox-light",
  "dracula",
  "alucard",
  "solarized-dark",
  "solarized-light",
  "everforest-dark",
  "everforest-light",
  "kanagawa-wave",
  "kanagawa-dragon",
  "kanagawa-lotus",
  "one-dark",
  "one-light",
  "ayu-dark",
  "ayu-mirage",
  "ayu-light",
  "github-dark",
  "github-dark-dimmed",
  "github-light",
  "omp-paper",
  "omp-ink-ivory",
  "omp-terminal",
  "omp-warm-night",
  "omp-glass-night",
  "omp-graphite",
  "omp-rose-dusk",
  "omp-forest",
];

/** The styles' cards (`style.ts` STYLES): how the app is drawn apart from its colours. */
export const STYLE_CARDS = [
  { id: "tern", name: "Tern", words: "The app's own look: Geist, compact, cards." },
  {
    id: "paper",
    name: "Paper",
    words: "Answers in a serif reading column; quiet sans around them.",
  },
  { id: "console", name: "Console", words: "Dense and neutral, hairlines instead of cards." },
  { id: "blocks", name: "Blocks", words: "Every tool call a typed block with a mono header." },
  {
    id: "glass",
    name: "Glass",
    words: "Large radii, floating translucent panes on the theme's own page.",
  },
  { id: "roomy", name: "Roomy", words: "iPhone text sizes and finger-size rows everywhere." },
];

/**
 * The look after a gallery card is picked (the web's `pickTheme`): the theme is kept for its mode, and a look that is
 * not following the system shows it at once, in its mode.
 */
export function pickedLook(look, id, mode) {
  const next = Object.assign({}, look);
  if (mode === "light") next.themeLight = id;
  else next.themeDark = id;
  if (look.themeMode !== "system") next.themeMode = mode;
  return next;
}

/**
 * The idle close a look holds, as hours (0 for "never"), or null when it holds none (a look written before it had one:
 * this computer's choice stays).
 */
export function closeAfterOf(look) {
    const value = look === null || typeof look !== "object" ? undefined : look.closeAfter;
    if (value === "never") return 0;
    return [1, 12, 24, 168].indexOf(value) >= 0 ? value : null;
}

/** The look's theme mode as the switch shows it: "system", "light" or "dark" (left out, dark, as `themeOf` reads it). */
export function modeOf(look) {
  const mode = look.themeMode;
  return mode === "system" || mode === "light" ? mode : "dark";
}
