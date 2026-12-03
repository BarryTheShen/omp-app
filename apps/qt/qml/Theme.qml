pragma Singleton
import QtQuick

// The theme the app draws with, by the web app's own token names (`styles/themes.css`, through `ThemeData.qml`, which
// `tools/themes.ts` writes): the same colours as the web app for each of its themes. `themeId` is the look every device
// shares (AppLookStore); Tern Dark until it is read.
QtObject {
    property string themeId: "tern-dark"
    readonly property var theme: ThemeData.themes[themeId] || ThemeData.themes["tern-dark"]
    readonly property var c: theme.colors
    readonly property bool dark: theme.mode === "dark"

    // Surfaces, from the back to the front.
    readonly property color page: c["page"]
    readonly property color panel: c["panel"]
    readonly property color card: c["card"]
    readonly property color raise: c["raise"]
    readonly property color pop: c["pop-bg"]
    readonly property color chip: c["chip-bg"]
    readonly property color codeBg: c["code-bg"]
    readonly property color dim: c["dim"]

    // Text: strongest to faintest.
    readonly property color t1: c["t1"]
    readonly property color t2: c["t2"]
    readonly property color t3: c["t3"]
    readonly property color t4: c["t4"]

    // Lines, faintest to strongest.
    readonly property color l1: c["l1"]
    readonly property color l2: c["l2"]
    readonly property color l3: c["l3"]
    readonly property color l4: c["l4"]

    readonly property color accent: c["accent"]
    readonly property color accentInk: c["accent-ink"]
    readonly property color accentFill: c["accent-fill"]
    readonly property color ok: c["ok-ink"]
    readonly property color warn: c["warn-ink"]
    readonly property color bad: c["bad-ink"]
    /** The bad colour itself, for tints (a destructive button's 10 % fill); `bad` is its readable shade for text. */
    readonly property color badBase: c["bad"]
    readonly property color live: c["live"]

    readonly property color synString: c["syn-string"]

    // The web app's type: its sizes in pixels (`index.css`), the system's sans and mono faces.
    readonly property string sans: "sans-serif"
    readonly property string mono: "monospace"
    readonly property int small: 12
    readonly property int body: 14
    readonly property int title: 15

    // CSS's `color-mix(in oklch, a p%, b)`, near enough: `a` laid over `b` at `p`; over transparent, `a` at `p`.
    function mix(a, p, b) {
        return Qt.tint(b, Qt.rgba(a.r, a.g, a.b, p))
    }
    function faded(a, p) {
        return Qt.rgba(a.r, a.g, a.b, p)
    }
    /** A tool card's tone (`tv-badge--<tone>`, `tv-note--<tone>`) as its ink; no tone, the muted text. */
    function toneInk(tone) {
        return tone === "accent" ? accentInk : tone === "ok" ? ok : tone === "err" ? bad : tone === "warn" ? warn : t2
    }
}
