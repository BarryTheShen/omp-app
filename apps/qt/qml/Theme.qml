pragma Singleton
import QtQuick
import app.omp.desktop
import "look.mjs" as Look

// The theme the app draws with, by the web app's own token names (`styles/themes.css`, through `ThemeData.qml`, which
// `tools/themes.ts` writes): the same colours as the web app for each of its themes. `themeId` is the look every device
// shares (AppLookStore); until it is read, the one this computer showed last, from the first frame on (as the web's).
QtObject {
    id: root
    readonly property var keptLook: Look.readLook(Pace.keptLook())
    property string themeId: Look.themeOf(keptLook, Qt.styleHints.colorScheme === Qt.ColorScheme.Light, ThemeData.themes)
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
    /** The same of the good and the warning colour: dots, bars and tints. */
    readonly property color okBase: c["ok"]
    readonly property color warnBase: c["warn"]
    readonly property color live: c["live"]

    readonly property color synString: c["syn-string"]

    /** A chart's colours, as the web's (`dashboard/palette.ts`): the accent first, then the syntax hues. */
    readonly property var seriesNames: ["accent", "syn-string", "syn-keyword", "syn-function", "syn-number", "syn-type", "syn-property", "warn"]
    /** The colour of a chart's `index`th series. */
    function series(index) { return Qt.color(c[seriesNames[index % seriesNames.length]]) }

    // The style: how the app is drawn apart from its colours (the web's `theme/style.ts` and `styles/looks.css`), from
    // the look every device shares; Tern, the app's own, until it is read. Each holds the web style's text size and
    // radii (chip, control, card, panel), the transcript's width, the agent's prose, and the shapes of your turn, the
    // tool cards and the message box. Tern's are this app's own sizes, so Tern draws as before.
    readonly property string keptStyle: Look.styleOf(keptLook, styles)
    property string styleId: keptStyle
    /** The style wanted. It comes in steps, a frame between them, each of which lays the window's texts out about once: at
     *  once, they held it for 0.3 to 0.7 s. Meanwhile (`restyles`) what is not in sight lets go of what it has made. */
    property string styleWanted: keptStyle
    /** A look was shown before, or read: what comes from now on is a change. The very first comes at once. */
    property bool lookShown: Object.keys(keptLook).length > 0
    readonly property bool restyles: styleWanted !== styleId
    readonly property list<string> steps: ["sansOf", "monoOf", "sizesOf", "smallOf", "remOf", "proseOf", "leadingOf", "columnOf", "styleId"]
    property string sansOf: keptStyle
    property string monoOf: keptStyle
    property string sizesOf: keptStyle
    property string smallOf: keptStyle
    property string remOf: keptStyle
    property string proseOf: keptStyle
    property string leadingOf: keptStyle
    property string columnOf: keptStyle
    onStyleWantedChanged: {
        if (lookShown) return takeTurns()
        for (const name of steps) root[name] = styleWanted
    }
    onThemeIdChanged: if (lookShown) takeTurns()
    readonly property Timer step: Timer {
        interval: 16
        onTriggered: {
            // Until all of them are: another may be chosen halfway, the one before it too.
            const next = root.steps.find((name) => root[name] !== root.styleWanted)
            if (next !== undefined) root[next] = root.styleWanted
            else root.nextParts()
            if (next !== undefined || root.turning) start()
        }
    }

    /**
     * The parts of the texts there are (`MdPart`), by a number each: the words of a chat take longest to lay out. They take
     * another style once the steps above are done, and another theme's colours, one after another, those in sight first.
     */
    readonly property var parts: new Map()
    readonly property var turns: ({ joined: 0, left: [] })
    /** Some of them still wait for their turn. */
    property bool turning: false
    function joins(part) {
        turns.joined += 1
        parts.set(turns.joined, part)
        return turns.joined
    }
    function leaves(number) { parts.delete(number) }
    function takeTurns() {
        for (const part of parts.values()) part.waits = true
        turns.left = []
        turning = true
        step.restart()
    }
    /** Lets the next ones take theirs: as many as a frame has room for, and one at least. */
    function nextParts() {
        const end = Date.now() + 8
        if (turns.left.length === 0) {
            const away = [...parts].map(([number, part]) => [number, part.waits ? part.away() : -1])
            turns.left = away.filter((each) => each[1] >= 0).sort((a, b) => a[1] - b[1]).map((each) => each[0])
        }
        while (turns.left.length > 0) {
            const part = parts.get(turns.left.shift())
            if (part !== undefined) part.waits = false
            if (Date.now() >= end) break
        }
        turning = turns.left.length > 0
    }
    readonly property var styles: ({
        tern: { text: 14, chip: 6, ctl: 8, card: 12, panel: 16, column: 720, prose: "sans-serif", proseSize: 14, proseLeading: 1.55,
                turn: "bubble", tool: "card", box: 12 },
        paper: { text: 15, chip: 8, ctl: 10, card: 14, panel: 18, column: 680, prose: "serif", proseSize: 17.5, proseLeading: 1.68,
                 turn: "quote", tool: "note", box: 24 },
        console: { text: 13.5, chip: 4, ctl: 5, card: 6, panel: 8, column: 860, prose: "sans-serif", proseSize: 13.5, proseLeading: 1.55,
                   turn: "rule", tool: "rule", box: 6 },
        blocks: { text: 14, chip: 2, ctl: 3, card: 3, panel: 4, column: 820, prose: "sans-serif", proseSize: 14, proseLeading: 1.55,
                  turn: "prompt", tool: "block", box: 3 },
        glass: { text: 14.5, chip: 999, ctl: 14, card: 18, panel: 24, column: 720, prose: "sans-serif", proseSize: 14.5, proseLeading: 1.55,
                 turn: "pill", tool: "glass", box: 26 },
        roomy: { text: 17, chip: 10, ctl: 12, card: 14, panel: 16, column: 720, prose: "sans-serif", proseSize: 17, proseLeading: 1.47,
                 turn: "messages", tool: "round", box: 24 }
    })
    readonly property var style: styles[styleId] || styles.tern

    // The web app's faces, bundled as the web bundles them (`main.tsx`'s fontsource imports): Tern's Geist and Geist Mono
    // (`themes.css`), and each style's own (`looks.css`): Inter for the UI of Paper, Console, Blocks and Glass, Source
    // Serif 4 for Paper's prose, JetBrains Mono for Paper's and Blocks' code; Roomy's UI is the system's.
    // One file per weight and slant with every letter in it (`tools/fonts.py` makes them): the web's own files hold one
    // script each, and Qt took the second in the first one's place, so all plain text was in the system's face.
    // Loaded when a style shows them, all others one by one after the start (`Pace.addFace`: 3 to 6 ms each).
    readonly property list<string> cuts: ["400", "400-italic", "500", "500-italic", "600", "600-italic", "700", "700-italic"]
    function face(file, family) {
        for (const cut of cuts) Pace.addFace(file + "-" + cut)
        return family
    }
    readonly property string interFace: "Inter"
    readonly property string serifFace: "Source Serif 4"
    readonly property Timer others: Timer {
        property int next: 0
        interval: 100
        repeat: true
        readonly property var files: ["geist", "geist-mono", "inter", "source-serif-4", "jetbrains-mono"]
        running: next < files.length * root.cuts.length
        onTriggered: {
            Pace.addFace(files[Math.floor(next / root.cuts.length)] + "-" + root.cuts[next % root.cuts.length])
            next += 1
        }
    }
    // The UI face, code's and the agent's prose, by style.
    readonly property string sans: sansOf === "tern" ? face("geist", "Geist") : sansOf === "roomy" ? systemSans : face("inter", interFace)
    readonly property string mono: monoOf === "paper" || monoOf === "blocks" ? face("jetbrains-mono", "JetBrains Mono") : face("geist-mono", "Geist Mono")
    readonly property string prose: sansOf === "paper" ? face("source-serif-4", serifFace) : sans
    /** The system's UI face (Roomy's, and the fallback), as the app started with it. */
    property string systemSans: ""

    // The web app's type: its sizes in pixels (`index.css`, scaled by the style's text size).
    // The UI's text is rem-sized as the web's (`index.css`: Tern's UI text, `text-sm`, is 13 px, `text-xs` 12), the same
    // in every style but Roomy, whose root is 17 px instead of 16.
    readonly property real text: styles[sizesOf].text
    /** The same for what is 12 px and smaller in Tern, about half of all words: another style comes to them by themselves. */
    readonly property real textOfSmall: styles[smallOf].text
    readonly property int column: styles[columnOf].column
    readonly property real proseSize: styles[proseOf].proseSize
    readonly property real proseLeading: styles[leadingOf].proseLeading
    readonly property real rem: remOf === "roomy" ? 17 / 16 : 1
    readonly property int small: Math.round(12 * rem)
    /** The web's small buttons' words (`text-[0.8rem]`); `tight` with it. */
    readonly property real control: 12.8 * rem
    /** `px` of a size with a part of a pixel. */
    function fine(n) { return n * text / 14 }
    /** The room between letters that makes words of a whole size as long as they are at `n` px, which Qt rounds. */
    function tight(n, mono) { return (n - Math.round(n)) * (mono === true ? 0.6 : 0.5) }
    /** The height of a line of words `n` px large, as the web's text sizes have it (1.4 of the size, but for a few), in
     *  whole pixels: a layout gives each part of one a pixel more. */
    function leading(n) {
        const size = Math.round(n / rem)
        const line = size === 12 ? 16 : size === 16 ? 24 : size === 18 || size === 20 ? 28 : size === 24 ? 32 : size * 1.4
        return Math.round(line * rem)
    }
    /** What points at a thing before it presses it: all but a finger. */
    readonly property int pointers: PointerDevice.AllDevices & ~PointerDevice.TouchScreen
    /** Holds no point (`Item.containmentMask`): a control that shows only while its row is pointed at has it until then, so
     *  a finger does not press what is not to be seen. The keys still reach it, and show it. */
    readonly property QtObject nowhere: QtObject { function contains(point: point): bool { return false } }
    /** How long the pointer rests on something before its tooltip shows, the web's. */
    readonly property int tipDelay: 500
    readonly property int body: Math.round(13 * rem)
    readonly property int title: px(15)
    /** A text size this app draws at in Tern, in the style's text size (CSS's `calc(var(--host-text-size) * n / 14)`). */
    function px(n) {
        return Math.round(n * (n > 12 ? text : textOfSmall) / 14)
    }
    /**
     * A corner this app rounds by `r` in Tern, in the style: by the size it is, a chip's (up to 6), a control's (up to
     * 10), a card's (up to 14) or a panel's, each scaled as the style's radius of that kind is to Tern's.
     */
    function radius(r) {
        const kind = r <= 6 ? "chip" : r <= 10 ? "ctl" : r <= 14 ? "card" : "panel"
        return r * style[kind] / styles.tern[kind]
    }

    // A tool card as the style draws it (`.tv-card`): Tern's card; Paper's quiet note; Console's hairlines above and
    // under; Blocks' typed block with its state's bar at the left; Glass's translucent card; Roomy's rounder card.
    readonly property real toolRadius: style.tool === "rule" ? 0 : style.tool === "note" ? 10 : style.ctl
    readonly property color toolFill: style.tool === "note" ? faded(t1, 0.04) : style.tool === "rule" ? "transparent"
        : style.tool === "block" ? codeBg : style.tool === "glass" ? faded(card, 0.6) : card
    /** The card's border for `ink` (its state's): none for a note, the hairlines and the bar drawn on their own. */
    function toolBorder(ink) {
        return style.tool === "note" || style.tool === "rule" || style.tool === "block" ? "transparent" : ink
    }
    // The message box (`.composer-box`): its corners, its fill (Glass's translucent), and Blocks' mono face.
    readonly property real boxRadius: style.box
    readonly property color boxFill: style.tool === "glass" ? faded(card, 0.7) : card
    readonly property string boxFont: style.turn === "prompt" ? mono : sans

    // CSS's `color-mix(in oklch, a p%, b)`, near enough: `a` laid over `b` at `p`; over transparent, `a` at `p`.
    function mix(a, p, b) {
        return Qt.tint(b, Qt.rgba(a.r, a.g, a.b, p))
    }
    function faded(a, p) {
        return Qt.rgba(a.r, a.g, a.b, p)
    }
    /** A line's colour over a fill, both seen through: CSS draws a box's fill under its border too, Qt only inside it. */
    function over(fill, line) {
        const a = line.a + fill.a * (1 - line.a)
        const mix = (l, f) => a === 0 ? 0 : (l * line.a + f * fill.a * (1 - line.a)) / a
        return Qt.rgba(mix(line.r, fill.r), mix(line.g, fill.g), mix(line.b, fill.b), a)
    }
    /** A colour at `p` of its own opacity: Tailwind's `bg-input/30` (a colour with alpha, mixed with transparent). */
    function alpha(a, p) {
        return Qt.rgba(a.r, a.g, a.b, a.a * p)
    }
    /** A tool card's tone (`tv-badge--<tone>`, `tv-note--<tone>`) as its ink; no tone, the muted text. */
    function toneInk(tone) {
        return tone === "accent" ? accentInk : tone === "ok" ? ok : tone === "err" ? bad : tone === "warn" ? warn : t2
    }
}
