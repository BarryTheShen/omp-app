// The look every device shares (`A1.appLookStore`, the web's look/sync.ts) as the theme and style this app shows: the
// web's `writeThemeLook` then `resolved()` (theme/theme.ts), and its `setStyle` (theme/style.ts), for a device that
// keeps no look of its own. Held to the web by tools/look.test.ts, which runs theme.ts and style.ts themselves.

const DEFAULTS = { light: "tern-light", dark: "tern-dark" }

/**
 * The theme for `look` (its `themeMode`, `themeLight`, `themeDark`; any left out): a mode left out is dark; a mode's
 * theme is the look's if it is a theme of that mode (`themes`, by id, each with its `mode`), else Tern's; "system"
 * follows the system's scheme (`systemLight`).
 */
export function themeOf(look, systemLight, themes) {
    const of = (mode) => {
        const id = mode === "light" ? look.themeLight : look.themeDark
        const theme = typeof id === "string" && Object.prototype.hasOwnProperty.call(themes, id) ? themes[id] : undefined
        return theme !== undefined && theme.mode === mode ? id : DEFAULTS[mode]
    }
    const mode = look.themeMode ?? "dark"
    if (mode === "system") return of(systemLight ? "light" : "dark")
    return of(mode === "light" ? "light" : "dark")
}

/** The style for `look`: its `style` when it is one of `styles` (by id), else Tern, the app's own. */
export function styleOf(look, styles) {
    const id = look.style
    return typeof id === "string" && Object.prototype.hasOwnProperty.call(styles, id) ? id : "tern"
}

/** The look from the session's JSON; an empty or unreadable one is the app's defaults. */
export function readLook(json) {
    if (!json) return {}
    try {
        const look = JSON.parse(json)
        return look !== null && typeof look === "object" && !Array.isArray(look) ? look : {}
    } catch (error) {
        return {}
    }
}
