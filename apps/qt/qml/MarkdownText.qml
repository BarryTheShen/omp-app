import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "links.mjs" as Links
import "mdblocks.mjs" as Md

// Markdown as the web's transcript draws it (#8): read by the web's own parser into blocks (`mdblocks.mjs`), each drawn
// with the web's sizes and spacing (`MdBlocks.qml`, from `transcript.css`), fenced code on its own (`CodeBlock.qml`), and
// every link doing what the web's does (`links.mjs`): a Workbench thread opens (`openThread`), a `#section` brings its
// heading into view (`anchorAt`, for the view around to scroll), a file of the chat's folder opens in the app's viewer
// (`session.openFile`), a SiYuan block, a page or mail goes to the system; anything else does nothing. A link that
// cannot open says why (`said`).
ColumnLayout {
    id: md
    property string markdown: ""
    /** Workbench's thread ids, which become links (`threads.mjs` `knownIds`); null for none. */
    property var knownIds: null
    /** The chat's folder, which file links open in; "" when the text belongs to none. */
    property string folder: ""
    /** Where relative links start, inside the folder (a Markdown file's own folder). */
    property string from: ""
    property var session: null
    /** Files that its links open are only looked at (the text is of such a one). */
    property bool readOnly: false
    /** Whether its small pages run (` ```widget `). */
    property bool programs: true
    property color color: Theme.t1
    property string fontFamily: Theme.sans
    property real fontSize: Theme.body
    /** What a heading's steps count from (`Md.headingPx`): 14 px whatever the text's size, but for the chat's own text. */
    property real headingSize: Theme.px(14)
    /** The line height, as a multiple of the size (CSS's unitless `line-height`). */
    property real leading: 1.55
    property bool italic: false
    /** The reply is still streaming: a figure's fence not yet closed holds its room, a table at its end has no chart yet. */
    property bool streaming: false
    property int weight: Font.Normal
    /** Whether `implicitWidth` tells the widest block's own width. */
    property bool ownWidth: false
    signal openThread(string id)
    signal anchorAt(Item item, real y)
    signal said(string text)
    /** Review these settings, under the settings a chat proposes: the setup's plan opens on them. */
    signal setupWanted(string text)
    spacing: 0

    /** How inline text is drawn (`mdblocks.mjs` `codeChip`): the theme's link ink, code's chip and words, the faces. */
    readonly property var inlineStyle: ({
        link: String(Theme.accentInk), codeFill: String(Theme.card), codeInk: String(Theme.synString), mono: Theme.mono,
        codeSize: Math.round(fontSize * 0.86 * 10) / 10, equation: md.session === null ? null : md.typeset,
        diagram: md.session === null ? null : md.drawDiagram, svgImage: md.session === null ? null : md.drawSvg,
        picture: md.session === null || md.folder === "" ? null : md.ownPicture, streaming: false,
        chartColors: { series: [hex(Theme.accentInk), hex(Theme.ok), hex(Theme.warn), hex(Theme.live)], text: hex(Theme.t1),
                       muted: hex(Theme.t3), grid: hex(Theme.t4), font: Theme.sans }
    })
    /** The same for the text's last part, which a reply is still writing. */
    readonly property var endStyle: streaming ? Object.assign({}, inlineStyle, { streaming: true }) : inlineStyle
    /** A colour as `#rrggbb`: Qt's SVG reads no `#aarrggbb` and no `rgba(…)`. */
    function hex(color) {
        const text = String(color)
        return text.length === 9 ? "#" + text.slice(3) : text
    }
    /** A reply's Mermaid diagram drawn by the session in the theme's colours (`diagram`), `{drawing}` until it is, or null. */
    function drawDiagram(source) {
        const said = md.session.diagram(source, JSON.stringify({
            dark: Theme.dark, background: hex(Theme.card), surface: hex(Theme.raise), text: hex(Theme.t1),
            muted: hex(Theme.t3), border: hex(Theme.t4), font: Theme.sans }))
        return said === "" ? null : JSON.parse(said)
    }
    /** The path of a picture in the chat's folder, which the text shows (`TextPicture.qml`); null for one outside it. */
    function ownPicture(href) {
        const file = Links.resolveFileLink(href, md.folder, md.from)
        return file.kind === "file" ? file.path : null
    }
    /** An SVG (a reply's own, a table's chart) as an image by the session (`svgImage`), or null. */
    function drawSvg(svg) {
        const said = md.session.svgImage(svg)
        return said === "" ? null : JSON.parse(said)
    }
    /** The text's face, whose x-height sets an equation inside a line on the text's baseline (`omp_core::math`). */
    FontMetrics {
        id: textMetrics
        font.family: md.fontFamily
        font.pixelSize: md.fontSize
    }
    /** An equation typeset in the text's colour at `scale` of its size (a heading's, a table's) by the session, or null. */
    function typeset(tex, display, scale) {
        const by = scale === undefined ? 1 : scale
        const said = md.session.equation(tex, display, hex(md.color), md.fontSize * by, textMetrics.xHeight * by)
        return said === "" ? null : JSON.parse(said)
    }
    /** Only this much of a text is formatted; what follows in a longer one (a pasted log) stands plain under it. */
    property int formats: 40000
    readonly property int cutAt: Md.cutAt(markdown, formats)
    readonly property var plain: cutAt < markdown.length ? Md.pieces(markdown.slice(cutAt), 5000) : []
    /**
     * What is formatted, in parts that are read and drawn one by one (`Md.parts`): a reply of 40,000 characters was read and
     * laid out anew as a whole with each word that came, and a plan of 90,000 opened after a second of standing still.
     */
    readonly property var parts: was.parts = Md.parts(cutAt < markdown.length ? markdown.slice(0, cutAt) : markdown, gradual ? 700 : 2000, was.parts)
    readonly property var was: ({ parts: undefined })
    /** The links the text defines, as a text of its own: read from `parts`, which is another with each word that comes, all
     *  the parts of a reply were read and drawn anew each time, 5 s in one go for one of 18,000 characters with tables. */
    readonly property string defined: parts.defined
    /** The first part's blocks: all of a text that is not long. */
    readonly property alias blocks: beginning.blocks
    /** For a text by itself (a file): its first parts show at once, the others follow one after another, each a small one:
     *  one of 2,000 characters took 0.1 s and more to come, and to go. */
    property bool gradual: false
    /** How many of the parts under the first are there, and of the plain pieces under those. */
    property int partsMade: 1
    property int plainMade: 0
    readonly property int partsShown: gradual ? Math.min(partsMade, parts.starts.length - 1) : parts.starts.length - 1
    readonly property bool toCome: partsShown < parts.starts.length - 1
    onPlainChanged: plainMade = Math.min(plainMade, plain.length)
    Timer {
        interval: 16
        repeat: true
        running: md.toCome || md.plainMade < md.plain.length || md.wanted !== ""
        onTriggered: {
            if (md.toCome) md.partsMade = md.partsShown + 1
            else if (md.plainMade < md.plain.length) md.plainMade += 1
            if (md.wanted !== "") md.reveal(md.wanted)
        }
    }

    // The files it links to are loaded ahead while it stands on the screen, once it is written whole; its pictures load
    // themselves.
    readonly property string ahead: streaming || folder === "" || session === null || !markdown.includes("](") ? "[]"
        : JSON.stringify(Links.filesIn(Md.withoutPictures(markdown), folder, from))
    property string asked: "[]"
    function askAhead() {
        if (asked === ahead) return
        if (asked !== "[]") session.filesAhead(folder, asked, false)
        asked = ahead
        if (asked !== "[]") session.filesAhead(folder, asked, true)
    }
    onAheadChanged: Qt.callLater(askAhead)
    Component.onCompleted: Qt.callLater(askAhead)
    Component.onDestruction: if (asked !== "[]" && session) session.filesAhead(folder, asked, false)

    function follow(href) {
        const link = Links.linkKind(href)
        if (link.kind === "thread") md.openThread(link.value)
        else if (link.kind === "anchor") md.reveal(link.value)
        else if (link.kind === "system") Qt.openUrlExternally(link.value)
        else if (link.kind === "file") {
            if (md.folder === "") {
                md.said(href.trim() + " names a file, but this text belongs to no chat's folder.")
                return
            }
            const file = Links.resolveFileLink(link.value, md.folder, md.from)
            if (file.kind === "outside") md.said(file.path + " is outside this chat's folder: links open only its own files.")
            else if (md.session === null) return
            else if (md.readOnly) md.session.openFileToRead(md.folder, file.path)
            else md.session.openFile(md.folder, file.path)
        }
    }

    /** The headings drawn, in reading order (each `MdBlocks` heading carries its slug). */
    function headings(item, out) {
        for (const child of item.children) {
            if (child.objectName === "heading") out.push(child)
            headings(child, out)
        }
        return out
    }

    // The heading a `#fragment` names, GitHub's way across the whole text: a repeated heading's `-1` is the second. One in a
    // part that is still to come is shown once it is there, and again as the next parts come: nothing stands under it at
    // first, so it could come no higher than the view's foot, and what came next took it out of sight.
    property string wanted: ""
    property int again: 0
    function reveal(fragment) {
        const found = headings(md, [])
        const index = Links.headingIndex(found.map((each) => each.slug), fragment)
        if (fragment !== wanted) again = toCome ? 12 : 0
        else if (index !== -1) again -= 1
        wanted = (index === -1 ? toCome : again > 0) ? fragment : ""
        if (index === -1) return
        // Its part may have been made this moment, and stands at the text's top until it is laid out.
        Pace.settle(md)
        md.anchorAt(found[index], 0)
    }

    MdBlocks {
        id: beginning
        Layout.fillWidth: true
        readonly property string words: md.parts.parts[0]
        readonly property bool alone: md.parts.starts.length === 1
        blocks: Md.blocks(words, md.knownIds, alone ? md.endStyle : md.inlineStyle, { first: true, last: alone, defined: md.defined })
        of: ({ owner: md })
    }
    // The rest of a long text.
    Loader {
        Layout.fillWidth: true
        active: md.partsShown > 0 || md.plainMade > 0
        visible: active
        sourceComponent: ColumnLayout {
            spacing: 0
            SteadyRepeater {
                id: rest
                places: md.partsShown
                // Let go by hand as the text goes: they then end a few at a time (`goesInParts`), not all with it.
                Component.onDestruction: model = null
                // Each stands under the one before it as if they were read together.
                onItemAdded: (index, item) => {
                    item.above = index === 0 ? beginning : itemAt(index - 1)
                    const under = itemAt(index + 1)
                    if (under !== null) under.above = item
                }
                delegate: MdBlocks {
                    readonly property bool goesInParts: true // its end, by `TakeDown` (cpp/pace.cpp)
                    required property int index
                    property MdBlocks above: null
                    readonly property string words: md.parts.parts[index + 1] ?? ""
                    readonly property bool last: index + 2 === md.parts.starts.length
                    Layout.fillWidth: true
                    Layout.topMargin: above === null ? 0 : Md.between(above.blocks, blocks)
                    blocks: Md.blocks(words, md.knownIds, last ? md.endStyle : md.inlineStyle, { first: false, last: last, defined: md.defined })
                    of: ({ owner: md })
                }
            }
            Repeater {
                model: md.plainMade
                delegate: TextEdit {
                    required property int index
                    Layout.fillWidth: true
                    text: '<p style="margin:0; line-height:' + md.fontSize * md.leading + 'px;">' + Md.plainHtml(md.plain[index] ?? "") + "</p>"
                    textFormat: TextEdit.RichText
                    wrapMode: TextEdit.Wrap
                    readOnly: true
                    selectByMouse: true
                    selectionColor: Theme.accentFill
                    color: md.color
                    font.family: md.fontFamily
                    font.pixelSize: md.fontSize
                    font.italic: md.italic
                    font.weight: md.weight
                }
            }
        }
    }
}
