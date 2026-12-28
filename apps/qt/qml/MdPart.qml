import QtQuick
import app.omp.desktop
import "mdblocks.mjs" as Md

// One part of a Markdown text (`MarkdownText.parts`): its blocks, and the face and colours they are drawn in. The text gives
// it `of`, with itself as the `owner`: the last parts of one that is let go are still there when it is gone.
MdBlocks {
    id: part
    property string words: ""
    property bool first: false
    property bool last: false

    /**
     * What the app's style and its theme give its words. Another one of either comes to it in its turn (`Theme.joins`, which
     * lets it wait), and in one go: a family, a size and a line height that came to all texts one after another laid each
     * of them out as often, and held a chat for 0.2 s and more.
     */
    property bool waits: false
    readonly property var was: ({ said: "" })
    readonly property string said: waits ? was.said : was.said = JSON.stringify({
        family: of.owner.fontFamily, size: of.owner.fontSize, heading: of.owner.headingSize, leading: of.owner.leading,
        italic: of.owner.italic, weight: of.owner.weight, ink: hex(of.owner.color), mono: Theme.mono,
        codeSize: Math.round(of.owner.fontSize * 0.86 * 10) / 10, code: Theme.px(12), table: Md.TABLE_PX * Theme.rem,
        link: String(Theme.accentInk), codeFill: String(Theme.card), codeInk: String(Theme.synString),
        chartColors: { series: [hex(Theme.accentInk), hex(Theme.ok), hex(Theme.warn), hex(Theme.live)], text: hex(Theme.t1),
                       muted: hex(Theme.t3), grid: hex(Theme.t4), font: Theme.sans },
        diagramColors: { dark: Theme.dark, background: hex(Theme.card), surface: hex(Theme.raise), text: hex(Theme.t1),
                         muted: hex(Theme.t3), border: hex(Theme.t4), font: Theme.sans }
    })
    readonly property var face: JSON.parse(said)
    property int number: 0
    Component.onCompleted: number = Theme.joins(part)
    Component.onDestruction: Theme.leaves(number)
    /** How far it stands from what the window shows: 0 in it, and beyond all others when it is not shown at all. */
    function away() {
        if (!visible) return 1e9
        const top = mapToItem(null, 0, 0).y
        return Math.max(0, -top - height, top - Window.height)
    }

    /** A colour as `#rrggbb`: Qt's SVG reads no `#aarrggbb` and no `rgba(…)`. */
    function hex(color) {
        const name = String(color)
        return name.length === 9 ? "#" + name.slice(3) : name
    }

    /** How inline text is drawn (`mdblocks.mjs` `codeChip`): the face's colours, and what the session draws. */
    readonly property var style: Object.assign({
        equation: of.owner.session === null ? null : typeset, diagram: of.owner.session === null ? null : drawDiagram,
        svgImage: of.owner.session === null ? null : of.owner.drawSvg,
        picture: of.owner.session === null || of.owner.folder === "" ? null : of.owner.ownPicture,
        // The text's last part, which a reply is still writing.
        streaming: last && of.owner.streaming
    }, face)
    /** The words' face, whose x-height sets an equation inside a line on the text's baseline (`omp_core::math`). */
    FontMetrics {
        id: metrics
        // Whole pixels, as Qt rounds them for a size given by itself; within one value it cuts them off (17.5 → 17).
        font: Qt.font({ family: part.face.family, pixelSize: Math.round(part.face.size) })
    }
    /** An equation typeset in the text's colour at `scale` of its size (a heading's, a table's) by the session, or null. */
    function typeset(tex, display, scale) {
        const by = scale === undefined ? 1 : scale
        const drawn = of.owner.session.equation(tex, display, face.ink, face.size * by, metrics.xHeight * by)
        return drawn === "" ? null : JSON.parse(drawn)
    }
    /** A reply's Mermaid diagram drawn by the session in the theme's colours (`diagram`), `{drawing}` until it is, or null. */
    function drawDiagram(source) {
        const drawn = of.owner.session.diagram(source, JSON.stringify(face.diagramColors))
        return drawn === "" ? null : JSON.parse(drawn)
    }

    blocks: Md.blocks(words, of.owner.knownIds, style, { first: first, last: last, defined: of.owner.defined })
}
