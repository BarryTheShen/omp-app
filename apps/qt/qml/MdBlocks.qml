import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "mdblocks.mjs" as Md

// Blocks of a reply's Markdown (`mdblocks.mjs`), drawn as the web's transcript draws them (`transcript.css`, `.tr-md`):
// paragraphs, headings, lists (a list item holds blocks of its own, drawn by another of these), task boxes, code,
// quotes, tables, rules and equations, each with the web's sizes, colours and the space above it the web leaves.
// Positioned by hand, not by a layout: a layout rounds each part up to a whole pixel, and a page of short paragraphs grew
// by one with each of them.
Item {
    id: list
    /** The blocks (`Md.blocks`). */
    property var blocks: []
    /**
     * `{ owner }`: the MarkdownText these belong to (or a quote's stand-in for it), its faces, colours and link handling. In a
     * plain value, as Qt tells all who read a property when the object in it is gone: a list in a list, let go but still
     * there, then read them from nothing.
     */
    property var of: ({ owner: null })
    /** The widest block's own width: what holds a short text (a question's card) is as wide as that. */
    implicitWidth: {
        // Read only for who asks: it goes over every block each time one of them gets its width.
        if (of.owner === null || of.owner.ownWidth !== true) return 0
        let widest = 0
        for (const each of column.children) if (each.natural !== undefined) widest = Math.max(widest, each.natural)
        return widest
    }
    implicitHeight: column.height

    Column {
        id: column
        width: list.width
        SteadyRepeater {
            places: list.blocks.length
            delegate: Item {
                id: place
                required property int index
                readonly property real natural: block.implicitWidth
                width: list.width
                height: block.y + block.height + (block.modelData.foot ?? 0)
                Loader {
                    id: block
                    readonly property var modelData: list.blocks[place.index] ?? Md.NOTHING
                    y: modelData.gap
                    width: list.width
                    sourceComponent: ({ p: paragraph, h: heading, list: itemList, code: codeBlock, proposal: proposalBlock, quote: quote, table: table,
                                        hr: rule, math: equation, figure: figure, chart: figure, card: figure,
                                        widget: figure, picture: picture })[modelData.kind] || paragraph
                    // Its cells are in by now, however it was built: the row it is in has its height from the start.
                    onLoaded: if (item.measure !== undefined) item.measure()
                }
            }
        }
    }

    /** A run of rich text: selectable, its links followed by the MarkdownText. */
    component Rich: TextEdit {
        id: rich
        property string html: ""
        property real size: list.of.owner.fontSize
        property real leading: list.of.owner.leading
        readOnly: true
        selectByMouse: true
        wrapMode: Text.Wrap
        textFormat: TextEdit.RichText
        // CSS's line-height in pixels (Qt's own percentage is of the face's line, not of its size).
        text: '<p style="margin:0; line-height:' + size * leading + 'px;">' + html + "</p>"
        color: list.of.owner.color
        font.family: list.of.owner.fontFamily
        font.pixelSize: Math.round(size)
        font.letterSpacing: Theme.tight(size)
        font.italic: list.of.owner.italic
        font.weight: list.of.owner.weight
        selectionColor: Theme.accentFill
        onLinkActivated: (link) => list.activate(link, rich, richHover.point.position)
        CodeChips { words: rich; html: rich.html }
        HoverHandler { id: richHover; cursorShape: parent.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor }
    }

    /** A link clicked at `at` in `item`: a formula's shows its LaTeX (`showTex`), any other is followed. */
    function activate(link, item, at) {
        if (link.startsWith(Md.TEX_LINK)) {
            // The click selected the formula's picture as text; drop that, so no highlight stays over it.
            if (item.deselect) item.deselect()
            list.showTex(decodeURIComponent(link.slice(Md.TEX_LINK.length)), item, at)
        }
        else list.of.owner.follow(link)
    }

    /**
     * A formula's LaTeX, with Copy, under the point clicked in `item` (the web's `toggleTex` shows it after the formula).
     * Made at the first click: a reply's blocks are many, and few of them are ever asked.
     */
    property var texPopup: null
    function showTex(tex, item, at) {
        if (list.texPopup === null) list.texPopup = texPopupMaker.createObject(list)
        const point = item.mapToItem(list, at.x, at.y)
        list.texPopup.tex = tex
        list.texPopup.x = Math.max(0, Math.min(point.x - 12, list.width - list.texPopup.width))
        list.texPopup.y = point.y + 12
        list.texPopup.open()
    }
    Component {
        id: texPopupMaker
        Popup {
            id: texPopup
            property string tex: ""
            width: Math.min(texRow.implicitWidth + leftPadding + rightPadding, Math.max(160, list.width))
            // Takes the keys while open, so Escape closes it (its close policy), as a click outside does.
            focus: true
            padding: 6
            leftPadding: 10
            background: Rectangle { radius: Theme.radius(6); color: Theme.raise; border.color: Theme.l3 }
            onClosed: copyTex.text = "Copy"
            // The clipboard is reached through a text field (QML has no clipboard of its own).
            TextEdit { id: clipboardHelper; visible: false }
            contentItem: RowLayout {
                id: texRow
                spacing: 8
                Accessible.role: Accessible.Dialog
                Accessible.name: "LaTeX"
                TextEdit {
                    Layout.fillWidth: true
                    text: texPopup.tex
                    readOnly: true
                    selectByMouse: true
                    wrapMode: TextEdit.WrapAnywhere
                    color: Theme.t1
                    selectionColor: Theme.accentFill
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(12)
                    Accessible.name: "LaTeX: " + texPopup.tex
                }
                SettingRow.Plain {
                    id: copyTex
                    outlined: true
                    text: "Copy"
                    Accessible.name: "Copy LaTeX"
                    onClicked: {
                        clipboardHelper.text = texPopup.tex
                        clipboardHelper.selectAll()
                        clipboardHelper.copy()
                        clipboardHelper.text = ""
                        copyTex.text = "Copied"
                    }
                }
            }
        }
    }


    Component {
        id: paragraph
        Rich { html: parent ? parent.modelData.html : "" }
    }

    Component {
        id: heading
        Rich {
            readonly property var head: parent ? parent.modelData : ({ level: 2, html: "" })
            objectName: "heading"
            property string slug: head.slug || ""
            html: head.html
            // collab-web's sizes to its 14 (`Md.headingPx`), semibold, 1.3 apart.
            size: Math.round(list.of.owner.headingSize * Md.headingPx(head.level) / 14)
            leading: 1.3
            font.weight: Font.DemiBold
        }
    }

    Component {
        id: itemList
        Column {
            id: items
            readonly property var listing: parent ? parent.modelData : ({ items: [], ordered: false, start: 1 })
            // A list item's 2 px margins, collapsed between neighbours (`.tr-md li`).
            spacing: 2
            SteadyRepeater {
                places: items.listing.items.length
                delegate: Item {
                    id: entry
                    required property int index
                    readonly property var modelData: items.listing.items[index] ?? Md.NOTHING
                    width: items.width
                    height: Math.max(marker.height, held.height)
                    // The marker in the list's 22 px of padding: a bullet or a number at its right; a task's box (the web's
                    // checkbox, 13 px, the done one filled) at the column's edge, its words 24 px in.
                    Item {
                        id: marker
                        width: entry.modelData.task ? 24 : 22
                        height: list.of.owner.fontSize * list.of.owner.leading
                        // The browser's disc: a third of the face's height, its edge as far from the words.
                        Rectangle {
                            visible: !entry.modelData.task && !items.listing.ordered
                            anchors.right: parent.right
                            anchors.rightMargin: Math.round(list.of.owner.fontSize * 0.85)
                            anchors.verticalCenter: parent.verticalCenter
                            width: Math.floor((Math.floor(list.of.owner.fontSize * 2 / 3) + 1) / 2)
                            height: width
                            radius: width / 2
                            color: list.of.owner.color
                        }
                        Label {
                            visible: !entry.modelData.task && items.listing.ordered
                            anchors.right: parent.right
                            anchors.rightMargin: 5
                            anchors.verticalCenter: parent.verticalCenter
                            text: Md.marker(items.listing.ordered, items.listing.start, entry.index)
                            color: list.of.owner.color
                            font.family: list.of.owner.fontFamily
                            font.pixelSize: list.of.owner.fontSize
                        }
                        Rectangle {
                            visible: entry.modelData.task
                            anchors.verticalCenter: parent.verticalCenter
                            x: 1
                            width: 13
                            height: 13
                            radius: 3
                            color: entry.modelData.checked ? Theme.accentFill : "transparent"
                            border.width: entry.modelData.checked ? 0 : 1
                            border.color: Theme.t3
                            Icon {
                                visible: entry.modelData.checked
                                anchors.centerIn: parent
                                shape: "check"
                                size: 10
                                color: "#ffffff"
                            }
                        }
                    }
                    Loader {
                        id: held
                        x: marker.width
                        width: entry.width - x
                        source: "MdBlocks.qml"
                        onLoaded: {
                            item.of = list.of
                            item.blocks = Qt.binding(() => entry.modelData.blocks)
                        }
                    }
                }
            }
        }
    }

    // A figure of the reply (` ```mermaid `, ` ```svg `, a chart, a card, a widget): `FigureBlock.qml`.
    Component {
        id: figure
        FigureBlock {
            block: parent ? parent.modelData : ({})
            owner: list.of.owner
        }
    }

    // A picture of the chat's folder on a line of its own.
    Component {
        id: picture
        TextPicture {
            href: parent ? parent.modelData.href : ""
            alt: parent ? parent.modelData.alt : ""
            path: parent ? parent.modelData.path : ""
            owner: list.of.owner
        }
    }

    Component {
        id: codeBlock
        CodeBlock {
            code: parent ? parent.modelData.code : ""
            language: parent ? parent.modelData.language : ""
            session: list.of.owner.session
            fontSize: list.of.owner.fontSize
        }
    }

    Component {
        id: proposalBlock
        ProposalBlock { code: parent ? parent.modelData.code : ""; owner: list.of.owner }
    }

    Component {
        id: quote
        RowLayout {
            id: quoted
            readonly property var held: parent ? parent.modelData : ({ blocks: [] })
            spacing: 0
            // A bar in the accent at the left, the words muted (`.tr-md blockquote`), 2 px above and under them and their
            // own margins.
            Rectangle {
                Layout.fillHeight: true
                Layout.preferredWidth: 2
                color: Theme.accentInk
            }
            Loader {
                Layout.fillWidth: true
                Layout.leftMargin: 12
                Layout.topMargin: 2 + (quoted.held.over ?? 0)
                Layout.bottomMargin: 2 + (quoted.held.under ?? 0)
                source: "MdBlocks.qml"
                onLoaded: {
                    item.of = { owner: quoteMd }
                    item.blocks = Qt.binding(() => quoted.held.blocks)
                }
            }
            // The quote's words in the muted text, the rest as the reply's.
            QtObject {
                id: quoteMd
                readonly property color color: Theme.t2
                readonly property string fontFamily: list.of.owner.fontFamily
                readonly property real fontSize: list.of.owner.fontSize
                readonly property real headingSize: list.of.owner.headingSize
                readonly property real leading: list.of.owner.leading
                readonly property bool italic: list.of.owner.italic
                readonly property int weight: list.of.owner.weight
                readonly property var session: list.of.owner.session
                readonly property bool ownWidth: list.of.owner.ownWidth === true
                function follow(link) { list.of.owner.follow(link) }
            }
        }
    }

    Component {
        id: table
        // As wide as its words, up to the column, where its cells wrap; one that cannot be that narrow (a long address in a
        // cell) scrolls sideways (`.tr-md table`): 12.5 px words, the head on the raised fill at weight 550, 3 × 8 px
        // cells, the border's lines.
        Flickable {
            id: tableView
            readonly property var grid: parent ? parent.modelData : ({ head: [], rows: [], align: [] })
            implicitHeight: cells.implicitHeight
            contentWidth: cells.implicitWidth
            contentHeight: cells.implicitHeight
            flickableDirection: Flickable.HorizontalFlick
            boundsBehavior: Flickable.StopAtBounds
            clip: true
            interactive: contentWidth > width
            /**
             * Each column's width, as a browser lays a table out: its widest cell's while all of them fit; else between its
             * longest word and that, each by how much more it wants. (At most 360 px a column, whatever the room, cut a
             * table's last column off in a panel that had room for all of it once wrapped.)
             */
            property var widths: []
            property bool whole: false
            SideScroll {}
            function measure() {
                whole = true
                const columns = cells.columns
                const cell = []
                // (A cell on its way out, as the table's rows change, has no functions any more.)
                for (const each of cells.children) if (each.wanted !== undefined && each.needed !== undefined) cell.push(each)
                const widest = (of) => {
                    const out = Array(columns).fill(0)
                    for (const each of cell) out[each.column] = Math.max(out[each.column], of(each))
                    return out
                }
                const sum = (all) => all.reduce((total, each) => total + each, 0)
                // Neighbours share a line.
                const room = tableView.width + columns - 1
                const most = widest((each) => each.wanted)
                let next = most
                if (tableView.width > 0 && sum(most) > room) {
                    const least = widest((each) => each.needed())
                    const [wide, narrow] = [sum(most), sum(least)]
                    next = narrow >= room ? least
                        : most.map((each, at) => Math.floor(least[at] + (each - least[at]) * (room - narrow) / (wide - narrow)))
                }
                if (JSON.stringify(next) !== JSON.stringify(widths)) widths = next
            }
            onWidthChanged: if (whole) measure()
            FontMetrics { id: cellFont; font.family: list.of.owner.fontFamily; font.pixelSize: Math.round(Md.TABLE_PX * Theme.rem); font.letterSpacing: Theme.tight(Md.TABLE_PX * Theme.rem) }
            GridLayout {
                id: cells
                columns: tableView.grid.head.length
                // Neighbouring cells share their line, as `border-collapse` draws it.
                columnSpacing: -1
                rowSpacing: -1
                SteadyRepeater {
                    places: tableView.grid.head.length * (tableView.grid.rows.length + 1)
                    delegate: Rectangle {
                        required property int index
                        readonly property int row: Math.floor(index / cells.columns)
                        readonly property int column: index % cells.columns
                        readonly property bool header: row === 0
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        /** As wide as its words on one line, and as its longest word. */
                        readonly property real wanted: Math.ceil(cellText.implicitWidth) + 17
                        function needed() {
                            let longest = 0
                            for (const word of cellText.getText(0, cellText.length).split(/\s+/)) longest = Math.max(longest, cellFont.advanceWidth(word))
                            // Words in bold are a little wider than they measure here.
                            return Math.min(wanted, Math.ceil(longest * (header || /<b>|<strong>/.test(cellText.html) ? 1.08 : 1)) + 18)
                        }
                        // In a reply still coming.
                        onWantedChanged: if (tableView.whole) Qt.callLater(tableView.measure)
                        implicitWidth: tableView.widths[column] ?? Math.min(wanted, 360)
                        // 1.55 of its size a line, 3 px above and under, and its lines.
                        // (A layout rounds each row up: the parts of a pixel are given to every so many rows instead.)
                        readonly property real tall: cellText.lineCount * Md.TABLE_PX * Theme.rem * 1.55 + 8
                        implicitHeight: Math.floor(tall) + Math.round((row + 1) * (tall % 1)) - Math.round(row * (tall % 1))
                        color: header ? Theme.card : "transparent"
                        border.width: 1
                        border.color: Theme.l2
                        TextEdit {
                            id: cellText
                            x: 9
                            anchors.verticalCenter: parent.verticalCenter
                            width: parent.width - 17
                            readOnly: true
                            selectByMouse: true
                            wrapMode: Text.Wrap
                            textFormat: TextEdit.RichText
                            horizontalAlignment: tableView.grid.align[parent.column] === "right" ? Text.AlignRight
                                : tableView.grid.align[parent.column] === "center" ? Text.AlignHCenter : Text.AlignLeft
                            readonly property string html: (parent.header ? tableView.grid.head[parent.column]
                                : (tableView.grid.rows[parent.row - 1] ?? [])[parent.column]) ?? ""
                            text: '<p style="margin:0; line-height:' + Md.TABLE_PX * Theme.rem * 1.55 + 'px;">' + html + "</p>"
                            color: Theme.t1
                            font.family: list.of.owner.fontFamily
                            font.pixelSize: Math.round(Md.TABLE_PX * Theme.rem)
                            font.letterSpacing: Theme.tight(Md.TABLE_PX * Theme.rem)
                            font.weight: parent.header ? 550 : Font.Normal
                            selectionColor: Theme.accentFill
                            onLinkActivated: (link) => list.activate(link, cellText, cellHover.point.position)
                            CodeChips { words: cellText; html: cellText.html }
                            HoverHandler {
                                id: cellHover
                                cursorShape: parent.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor
                            }
                        }
                    }
                }
            }
        }
    }

    Component {
        id: rule
        Rectangle {
            implicitHeight: 1
            color: Theme.l2
        }
    }

    Component {
        id: equation
        // A display equation on its own line (`.tr-math`): typeset as the web's KaTeX, centred, half a line of room above
        // and under, scrolling sideways when wider than the column; its source where it does not parse.
        Flickable {
            id: shown
            readonly property var drawn: parent ? parent.modelData.drawn : null
            readonly property string tex: parent ? parent.modelData.tex : ""
            implicitHeight: (drawn !== null ? drawn.height : source.implicitHeight) + 14 + (interactive ? 6 : 0)
            contentWidth: Math.max(width, drawn !== null ? drawn.width : 0)
            contentHeight: implicitHeight
            flickableDirection: Flickable.HorizontalFlick
            boundsBehavior: Flickable.StopAtBounds
            interactive: contentWidth > width
            clip: true
            // The web's `overflow-x: auto` bar, so a cut-off equation shows that it goes on.
            ScrollBar.horizontal: AppScrollBar { policy: shown.interactive ? ScrollBar.AlwaysOn : ScrollBar.AlwaysOff; height: 6 }
            SideScroll {}
            // A click shows its LaTeX with Copy (`showTex`), as an inline formula's.
            TapHandler {
                cursorShape: Qt.PointingHandCursor
                onTapped: (point) => list.showTex(shown.tex, shown, point.position)
            }
            Image {
                visible: shown.drawn !== null
                x: Math.max(0, (shown.contentWidth - width) / 2)
                y: 7
                source: shown.drawn !== null ? shown.drawn.url : ""
                width: shown.drawn !== null ? Math.ceil(shown.drawn.width) : 0
                height: shown.drawn !== null ? Math.ceil(shown.drawn.height) : 0
                sourceSize: Qt.size(width * 2, height * 2)
            }
            Label {
                id: source
                visible: shown.drawn === null
                y: 7
                width: shown.width
                // As KaTeX's `throwOnError: false` draws it: the source, without its delimiters, in its error red.
                text: shown.tex
                textFormat: Text.PlainText
                wrapMode: Text.Wrap
                color: Md.KATEX_ERROR
                font.family: list.of.owner.fontFamily
                font.pixelSize: list.of.owner.fontSize
            }
        }
    }
}
