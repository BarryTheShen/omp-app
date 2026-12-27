import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import org.kde.syntaxhighlighting
import app.omp.desktop
import "tools.mjs" as Tools
import "links.mjs" as Links

// A tool call's card, as the web transcript's (`ToolView.tsx` with `tool-render.css`): its state's mark, the tool, what
// it works on and a chevron; open, the model's intent over the body the tool's renderer gives (qml/tools.mjs). The tool
// commands a `bash` call ran follow as cards of their own. The chat view (`holder`) keeps which cards are open.
ColumnLayout {
    id: tool
    property var call
    property var holder
    readonly property var drawn: call ? Tools.viewOf(call) : Tools.viewOf({ name: "", args: {}, state: "done", result: null })
    readonly property bool open: holder !== null && holder !== undefined && !!call && holder.callOpen(call.id)
    // What it printed so far shows 2 s after it first printed, as the web's (`holder.partialSince`, kept by the chat view,
    // since a running call's card is drawn anew whenever its row changes); gone, it hides at once. A step of a working
    // chat takes about a second: with 300 ms its card opened and shut at most of them.
    readonly property bool hasPartial: drawn.partial !== ""
    property bool partialShown: false
    readonly property int partialMs: 2000
    function syncPartial() {
        partialDelay.stop()
        if (!hasPartial || !holder) {
            partialShown = false
            return
        }
        const waited = Date.now() - holder.partialSince(call.id)
        partialShown = waited >= partialMs
        if (!partialShown) {
            partialDelay.interval = partialMs - waited
            partialDelay.start()
        }
    }
    onHasPartialChanged: syncPartial()
    // Open while its result or its arguments came cut (the window brings what its closed line shows): read them whole.
    readonly property bool cut: open && !!call && !!call.result && call.result.cut === true
    /** Its parts could not be read whole. */
    property bool unread: false
    function readWholeIfCut() {
        unread = false
        if (cut && holder && holder.session) holder.session.readWhole(call.id)
    }
    Connections {
        target: tool.cut && tool.holder ? tool.holder.session : null
        function onStepUnread(id) { if (id === tool.call.id) tool.unread = true }
        // The link was lost and the read with it: it said "Reading…" for good.
        function onChatOpened() { tool.readWholeIfCut() }
    }
    // Opened, or cut again: the chat's end was read again meanwhile, and brings what was read whole as its line shows it.
    onCutChanged: readWholeIfCut()
    Component.onCompleted: {
        syncPartial()
        readWholeIfCut()
    }
    Layout.fillWidth: true
    spacing: 8

    Rectangle {
        Layout.fillWidth: true
        implicitHeight: card.implicitHeight + 2
        radius: Theme.toolRadius
        color: Theme.toolFill
        border.color: Theme.toolBorder(tool.drawn.status === "err" ? Theme.faded(Theme.bad, 0.46) : Theme.l2)
        clip: true
        // Console's hairlines above and under; Blocks' bar at the left in the call's state (`.tv-card--error`).
        Rectangle { z: 1; visible: Theme.style.tool === "rule"; width: parent.width; height: 1; color: Theme.l2 }
        Rectangle {
            z: 1; visible: Theme.style.tool === "rule"; y: parent.height - 1; width: parent.width; height: 1
            color: Theme.l2
        }
        Rectangle {
            z: 1; visible: Theme.style.tool === "block"; width: 3; height: parent.height
            color: tool.drawn.status === "err" ? Theme.badBase : Theme.c["ok"]
        }

        ColumnLayout {
            id: card
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: 1
            spacing: 0

            Head {
                Layout.fillWidth: true
                status: tool.drawn.status
                name: tool.drawn.name
                runs: tool.drawn.summary
                open: tool.open
                tip: tool.drawn.label
                onTapped: tool.holder.toggleCall(tool.call.id)
            }

            // The body: the intent, then the renderer's blocks.
            Rectangle {
                Layout.fillWidth: true
                visible: tool.open
                implicitHeight: 1
                color: Theme.l2
            }
            ColumnLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 10
                Layout.rightMargin: 10
                Layout.topMargin: 8
                Layout.bottomMargin: 10
                visible: tool.open
                spacing: 8
                Label {
                    Layout.fillWidth: true
                    visible: tool.drawn.label !== ""
                    text: tool.drawn.label
                    color: Theme.t3
                    font.italic: true
                    font.pixelSize: Theme.px(11)
                    wrapMode: Text.Wrap
                }
                // It came as its closed line shows it: said until the rest is read, and when that could not be.
                RowLayout {
                    visible: tool.cut
                    spacing: 8
                    Label {
                        text: tool.unread ? "Could not load this step." : "Reading…"
                        color: Theme.t3
                        font.pixelSize: Theme.px(12)
                    }
                    AppButton { visible: tool.unread; text: "Try again"; onClicked: tool.readWholeIfCut() }
                }
                // By index, not `modelData`: a Repeater turns a JS array's items into Qt values, whose nested arrays
                // are no longer JS arrays (`Array.isArray` false), and the blocks' scripts would misread them.
                Repeater {
                    model: tool.open ? tool.drawn.body.length : 0
                    delegate: Loader {
                        required property int index
                        Layout.fillWidth: true
                        readonly property var block: tool.drawn.body[index]
                        sourceComponent: block.b === "out" ? outBlock : block.b === "diff" ? diffBlock
                                       : block.b === "cmd" ? cmdBlock : block.b === "kv" ? kvBlock
                                       : block.b === "images" ? imagesBlock : block.b === "note" ? noteBlock
                                       : block.b === "row" ? rowBlock : block.b === "todo" ? todoBlock
                                       : block.b === "faint" ? faintBlock : block.b === "table" ? tableBlock
                                       : block.b === "markdown" ? markdownBlock : block.b === "page" ? pageBlock : runsBlock
                    }
                }
            }

            // What a running tool printed so far, once it has been there `partialMs` (a tool that prints and ends soon
            // would flash it): its last lines, at most 160 px, following its end.
            Timer {
                id: partialDelay
                interval: tool.partialMs
                onTriggered: tool.partialShown = tool.hasPartial
            }
            Rectangle {
                Layout.fillWidth: true
                visible: tool.partialShown && tool.drawn.partial !== ""
                implicitHeight: 1
                color: Theme.l2
            }
            Flickable {
                id: partialScroll
                Layout.fillWidth: true
                Layout.leftMargin: 10
                Layout.rightMargin: 10
                Layout.topMargin: 6
                Layout.bottomMargin: 6
                visible: tool.partialShown && tool.drawn.partial !== ""
                implicitHeight: Math.min(160, partialText.implicitHeight)
                contentHeight: partialText.implicitHeight
                contentY: Math.max(0, contentHeight - height)
                boundsBehavior: Flickable.StopAtBounds
                clip: true
                Label {
                    id: partialText
                    width: partialScroll.width
                    text: tool.drawn.partial
                    textFormat: Text.PlainText
                    wrapMode: Text.WrapAnywhere
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(11)
                }
            }
        }
    }

    // The tool commands a bash call ran: a `--help` line, or the command's own card (this file, loaded with its call, as
    // a file cannot hold itself).
    Repeater {
        model: tool.drawn.commands.length
        delegate: Loader {
            required property int index
            Layout.fillWidth: true
            readonly property var command: tool.drawn.commands[index]
            Component.onCompleted: {
                if (command.help !== undefined)
                    sourceComponent = helpLine
                else
                    setSource("ToolView.qml", { call: command.call, holder: tool.holder })
            }
        }
    }
    Component {
        id: helpLine
        Label {
            text: parent ? parent.command.help : ""
            color: Theme.t1
            font.family: Theme.mono
            font.pixelSize: Math.round(Theme.fine(11.5))
            font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
        }
    }

    // —— blocks (parts.tsx) ——

    // A line of runs (`Badges`, a grep's head, an invalid input).
    Component {
        id: runsBlock
        Runs { runs: parent ? (parent.block.b === "badges" ? parent.block.items : parent.block.runs) : [] }
    }

    // `Output`: an uppercase title, the text (code in a box that scrolls sideways, else wrapped), folded past its lines.
    Component {
        id: outBlock
        ColumnLayout {
            id: out
            readonly property var block: parent ? parent.block : ({})
            property bool expanded: false
            spacing: 3
            Label {
                visible: out.block.title !== ""
                text: (out.block.title ?? "").toUpperCase()
                color: Theme.t3
                font.family: Theme.mono
                font.pixelSize: Theme.px(11)
                font.letterSpacing: 0.5
            }
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: outText.implicitHeight + (out.block.bare ? 0 : 14)
                                + (out.block.code && outFlick.interactive ? 8 : 0)
                radius: Theme.radius(4)
                color: out.block.bare ? "transparent" : Theme.codeBg
                Flickable {
                    id: outFlick
                    anchors.fill: parent
                    anchors.leftMargin: out.block.bare ? 1 : 9
                    anchors.rightMargin: out.block.bare ? 1 : 9
                    anchors.topMargin: out.block.bare ? 0 : 7
                    anchors.bottomMargin: out.block.bare ? 0 : 7
                    contentWidth: out.block.code ? Math.max(width, outText.implicitWidth) : width
                    contentHeight: outText.implicitHeight
                    flickableDirection: Flickable.HorizontalFlick
                    boundsBehavior: Flickable.StopAtBounds
                    interactive: contentWidth > width
                    clip: true
                    ScrollBar.horizontal: AppScrollBar { policy: outFlick.interactive ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }
                    SideScroll {}
                    TextEdit {
                        id: outText
                        width: out.block.code ? Math.max(outFlick.width, implicitWidth) : outFlick.width
                        readOnly: true
                        selectByMouse: true
                        textFormat: TextEdit.PlainText
                        wrapMode: out.block.code ? TextEdit.NoWrap : TextEdit.WrapAnywhere
                        text: out.expanded ? out.block.text : out.block.shown
                        color: out.block.error ? Theme.bad : Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Math.round(Theme.fine(11.5))
                        font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
                        selectionColor: Theme.accentFill
                        SyntaxHighlighter {
                            id: colours
                            Component.onCompleted: Pace.holdColours(colours)
                            textEdit: outText
                            definition: Tools.syntaxName(out.block.lang)
                            theme: Repository.defaultTheme(Theme.dark ? Repository.DarkTheme : Repository.LightTheme)
                        }
                    }
                }
            }
            Expand {
                visible: out.block.more > 0
                more: out.block.more
                expanded: out.expanded
                onToggled: out.expanded = !out.expanded
            }
        }
    }

    // `DiffBlock`: added rows green, removed red, hunk headers and gaps faint.
    Component {
        id: diffBlock
        ColumnLayout {
            id: diff
            readonly property var block: parent ? parent.block : ({})
            property bool expanded: false
            spacing: 3
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: diffRows.implicitHeight + 10 + (diffFlick.interactive ? 8 : 0)
                radius: Theme.radius(4)
                color: Theme.codeBg
                Flickable {
                    id: diffFlick
                    anchors.fill: parent
                    anchors.topMargin: 5
                    anchors.bottomMargin: 5
                    contentWidth: Math.max(width, diffRows.implicitWidth)
                    contentHeight: diffRows.implicitHeight
                    flickableDirection: Flickable.HorizontalFlick
                    boundsBehavior: Flickable.StopAtBounds
                    interactive: contentWidth > width
                    clip: true
                    ScrollBar.horizontal: AppScrollBar { policy: diffFlick.interactive ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }
                    SideScroll {}
                    Column {
                        id: diffRows
                        width: diffFlick.contentWidth
                        Repeater {
                            model: diff.expanded ? diff.block.all : diff.block.rows
                            delegate: Rectangle {
                                required property var modelData
                                width: diffRows.width
                                implicitWidth: diffLine.implicitWidth + 18
                                height: diffLine.implicitHeight
                                color: modelData.kind === "add" ? Theme.faded(Theme.ok, 0.11)
                                     : modelData.kind === "del" ? Theme.faded(Theme.bad, 0.11) : "transparent"
                                Label {
                                    id: diffLine
                                    x: 9
                                    text: modelData.text
                                    textFormat: Text.PlainText
                                    color: modelData.kind === "add" ? Theme.mix(Theme.ok, 0.7, Theme.t1)
                                         : modelData.kind === "del" ? Theme.mix(Theme.bad, 0.7, Theme.t1)
                                         : modelData.kind === "" ? Theme.t1 : Theme.t3
                                    font.family: Theme.mono
                                    font.pixelSize: Math.round(Theme.fine(11.5))
                                    font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
                                }
                            }
                        }
                    }
                }
            }
            Expand {
                visible: diff.block.more > 0
                more: diff.block.more
                expanded: diff.expanded
                onToggled: diff.expanded = !diff.expanded
            }
        }
    }

    // A command line: the prompt, its environment faint, the command.
    Component {
        id: cmdBlock
        RowLayout {
            readonly property var block: parent ? parent.block : ({})
            spacing: 7
            Label {
                Layout.alignment: Qt.AlignTop
                text: "$"
                color: Theme.accentInk
                font.family: Theme.mono
                font.pixelSize: Math.round(Theme.fine(11.5))
                font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
            }
            TextEdit {
                Layout.fillWidth: true
                readOnly: true
                selectByMouse: true
                wrapMode: TextEdit.WrapAnywhere
                textFormat: TextEdit.RichText
                text: Tools.cmdHtml(parent.block, Theme.t3, Theme.bad)
                color: Theme.t1
                font.family: Theme.mono
                font.pixelSize: Math.round(Theme.fine(11.5))
                font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
                selectionColor: Theme.accentFill
            }
        }
    }

    // `KvGrid`: keys faint, values beside them.
    Component {
        id: kvBlock
        GridLayout {
            readonly property var block: parent ? parent.block : ({})
            columns: 2
            columnSpacing: 10
            rowSpacing: 2
            Repeater {
                model: parent.block.pairs.length * 2
                delegate: Loader {
                    required property int index
                    readonly property var pair: parent.block.pairs[Math.floor(index / 2)]
                    Layout.fillWidth: index % 2 === 1
                    Layout.alignment: Qt.AlignTop
                    sourceComponent: index % 2 === 0 ? kvKey : kvValue
                }
            }
        }
    }
    Component {
        id: kvKey
        Label {
            text: parent ? parent.pair.k : ""
            color: Theme.t3
            font.family: Theme.mono
            font.pixelSize: Math.round(Theme.fine(11.5))
            font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
        }
    }
    Component {
        id: kvValue
        Runs { runs: parent ? parent.pair.runs : [] }
    }

    // `ResultImages`: thumbnails up to 180 px high; a click opens one full size.
    Component {
        id: imagesBlock
        Flow {
            readonly property var block: parent ? parent.block : ({})
            spacing: 6
            Repeater {
                model: parent.block.srcs
                delegate: Rectangle {
                    id: resultPicture
                    required property string modelData
                    required property int index
                    width: picture.width + 2
                    height: picture.height + 2
                    radius: Theme.radius(4)
                    color: Theme.codeBg
                    border.color: Theme.l2
                    Image {
                        id: picture
                        x: 1
                        y: 1
                        source: modelData
                        fillMode: Image.PreserveAspectFit
                        height: Math.min(180, implicitHeight)
                        width: implicitHeight > 0 ? implicitWidth * height / implicitHeight : 0
                        asynchronous: true
                        Accessible.name: "Open tool result image " + (resultPicture.index + 1)
                    }
                    // (The system's viewer takes no picture that is in no file: a click on one did nothing.)
                    HoverHandler { cursorShape: Qt.PointingHandCursor }
                    TapHandler { onTapped: resultPicture.Window.window.showPicture({ url: resultPicture.modelData, label: "Image " + (resultPicture.index + 1) }) }
                }
            }
        }
    }

    // `Note`: a callout, its tone's ink on its tone's wash.
    Component {
        id: noteBlock
        Rectangle {
            readonly property var block: parent ? parent.block : ({})
            implicitHeight: noteRuns.implicitHeight + 12
            radius: Theme.radius(4)
            color: block.tone === "" ? Theme.card : Theme.faded(Theme.toneInk(block.tone), 0.1)
            Runs {
                id: noteRuns
                x: 9
                y: 6
                width: parent.width - 18
                runs: parent.block.runs
                baseInk: parent.block.tone === "" ? Theme.t2 : Theme.toneInk(parent.block.tone)
            }
        }
    }

    // An HTML file it wrote in the chat's folder, as a page on the paired devices.
    Component {
        id: pageBlock
        PageShare {
            id: sharedPage
            session: tool.holder.session
            folder: tool.holder.chatFolder
            path: parent ? Tools.inFolder(folder, parent.block.path) : ""
            onRefused: (words) => tool.holder.say("Could not share it: " + words)
            // At the block's left, not across it.
            Item { Layout.fillWidth: true }
        }
    }

    // `Row`: a key faint, its value beside it.
    Component {
        id: rowBlock
        RowLayout {
            readonly property var block: parent ? parent.block : ({})
            spacing: 7
            RunLine {
                visible: parent.block.key !== null
                Layout.alignment: Qt.AlignTop
                runs: parent.block.key ?? []
                holder: tool.holder
                baseInk: Theme.t3
            }
            Runs {
                Layout.fillWidth: true
                runs: parent.block.runs
            }
        }
    }

    // The todo board: phases in capitals, each task with its state's mark.
    Component {
        id: todoBlock
        ColumnLayout {
            readonly property var block: parent ? parent.block : ({})
            spacing: 2
            Repeater {
                model: parent.block.items
                delegate: RowLayout {
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    Layout.topMargin: modelData.phase !== undefined && index > 0 ? 4 : 0
                    spacing: 7
                    Label {
                        visible: modelData.phase === undefined
                        Layout.preferredWidth: 12
                        horizontalAlignment: Text.AlignHCenter
                        text: modelData.icon ?? ""
                        color: modelData.status === "completed" ? Theme.ok : modelData.status === "in_progress" ? Theme.accentInk : Theme.t3
                        font.family: Theme.mono
                        font.pixelSize: Math.round(Theme.fine(11.5))
                        font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
                    }
                    Label {
                        Layout.fillWidth: true
                        text: modelData.phase !== undefined ? modelData.phase.toUpperCase() : modelData.text
                        color: modelData.phase !== undefined ? Theme.t2
                             : modelData.status === "completed" || modelData.status === "abandoned" ? Theme.t3 : Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: modelData.phase !== undefined ? 11 : 12
                        font.weight: modelData.phase !== undefined ? Font.DemiBold : Font.Normal
                        font.letterSpacing: modelData.phase !== undefined ? 0.4 : 0
                        font.strikeout: modelData.status === "abandoned"
                        wrapMode: Text.Wrap
                    }
                }
            }
        }
    }

    Component {
        id: faintBlock
        Label {
            text: parent ? parent.block.text : ""
            color: Theme.t3
            font.family: Theme.mono
            font.pixelSize: Math.round(Theme.fine(11.5))
            font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
            wrapMode: Text.WrapAnywhere
        }
    }

    // A cell's printed table, as the transcript's Markdown tables: heads over a rule, numbers to the right.
    Component {
        id: tableBlock
        GridLayout {
            id: table
            readonly property var block: parent ? parent.block : ({})
            readonly property int columnCount: block.columns.length
            columns: Math.max(1, columnCount)
            columnSpacing: 14
            rowSpacing: 2
            Repeater {
                model: table.block.columns
                delegate: Label {
                    required property var modelData
                    Layout.fillWidth: modelData.numeric !== true
                    horizontalAlignment: modelData.numeric ? Text.AlignRight : Text.AlignLeft
                    text: modelData.head
                    color: Theme.t1
                    font.pixelSize: Theme.px(13)
                    font.weight: Font.DemiBold
                }
            }
            Repeater {
                model: table.columnCount
                delegate: Rectangle {
                    Layout.fillWidth: true
                    implicitHeight: 1
                    color: Theme.l2
                }
            }
            Repeater {
                model: table.block.rows.length * table.columnCount
                delegate: Label {
                    required property int index
                    readonly property var column: table.block.columns[index % table.columnCount]
                    Layout.fillWidth: column.numeric !== true
                    horizontalAlignment: column.numeric ? Text.AlignRight : Text.AlignLeft
                    text: table.block.rows[Math.floor(index / table.columnCount)][index % table.columnCount] ?? ""
                    textFormat: Text.PlainText
                    color: Theme.t1
                    font.pixelSize: Theme.px(13)
                }
            }
        }
    }

    // A cell's printed Markdown, drawn as Markdown.
    Component {
        id: markdownBlock
        TextEdit {
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.Wrap
            textFormat: TextEdit.MarkdownText
            text: parent ? parent.block.text : ""
            font.family: Theme.sans
            color: Theme.t1
            font.pixelSize: Theme.px(13)
            selectionColor: Theme.accentFill
        }
    }

    // Runs of text, paths and chips, wrapped as one flow (a body's lines).
    component Runs: Flow {
        id: flow
        property var runs: []
        property color baseInk: Theme.t1
        spacing: 0
        Repeater {
            model: flow.runs
            delegate: Run { required property var modelData; run: modelData; baseInk: flow.baseInk; room: flow.width }
        }
    }

    // Runs kept to one line (a card's summary, a row's key): what does not fit is cut by the holder.
    component RunLine: Row {
        id: line
        property var runs: []
        property var holder: null
        property color baseInk: Theme.t1
        Repeater {
            model: line.runs
            delegate: Run { required property var modelData; run: modelData; holder: line.holder; baseInk: line.baseInk }
        }
    }

    // One run: a chip (`tv-badge`, its tone's ink on its wash), or words in their style's ink, wrapped within `room`
    // (none: one line). A link (`href`, a search's source) is in the accent and opens in the browser; the chip of an agent the
    // chat has (`holder`) opens it (`tv-agent-link`).
    component Run: Item {
        id: one
        property var run: ({})
        property var holder: null
        readonly property bool agent: chip && run.agent !== undefined && holder !== null && holder.hasAgent(run.agent)
        property color baseInk: Theme.t1
        property real room: -1
        readonly property bool chip: run.s === "badge"
        /** The page its link opens; "" for none. */
        readonly property string page: run.href === undefined ? "" : Links.outside(run.href)
        // A style's ink (`tv-err-text`, `tv-ok-text`, `tv-warn-text`, `tv-muted`, `tv-faint`, `tv-lines`, `tv-pattern`,
        // `tv-path`, a group's `title`).
        readonly property color ink: run.s === "plain" ? baseInk : run.s === "link" ? Theme.accentInk
                                   : run.s === "err" ? Theme.bad : run.s === "ok" ? Theme.ok : run.s === "warn" ? Theme.warn
                                   : run.s === "muted" ? Theme.t2 : run.s === "faint" || run.s === "lines" ? Theme.t3
                                   : run.s === "pattern" ? Theme.mix(Theme.accentInk, 0.75, Theme.t1) : Theme.t1
        implicitWidth: chip ? box.width : words.width
        implicitHeight: chip ? 18 : words.implicitHeight
        Rectangle {
            id: box
            visible: one.chip
            width: chipText.implicitWidth + 10
            height: 16
            y: 1
            radius: 3
            color: one.run.tone ? Theme.faded(Theme.toneInk(one.run.tone), chipHover.hovered ? 0.26 : 0.14) : Theme.card
            Label {
                id: chipText
                anchors.centerIn: parent
                text: one.chip ? one.run.t + (one.agent ? " ↗" : "") : ""
                color: one.run.tone ? Theme.toneInk(one.run.tone) : Theme.t2
                font.family: Theme.mono
                font.pixelSize: Theme.px(11)
                font.underline: chipHover.hovered
            }
            Accessible.role: one.agent ? Accessible.Button : Accessible.StaticText
            Accessible.name: one.agent ? "Open the agent " + one.run.t : chipText.text
            HoverHandler { id: chipHover; enabled: one.agent; cursorShape: Qt.PointingHandCursor }
            TapHandler { enabled: one.agent; onTapped: one.holder.openAgent(one.run.agent) }
        }
        Label {
            id: words
            visible: !one.chip
            width: one.room < 0 ? implicitWidth : Math.min(Math.ceil(implicitWidth), one.room)
            text: one.chip ? "" : one.run.t
            textFormat: Text.PlainText
            color: one.ink
            // A group's title is words, not code (`tv-group-title`).
            font.family: one.run.s === "title" ? Theme.sans : Theme.mono
            font.pixelSize: Math.round(Theme.fine(one.run.s === "title" ? 13 : 11.5))
            font.letterSpacing: Theme.tight(Theme.fine(one.run.s === "title" ? 13 : 11.5), true)
            font.underline: link.hovered
            wrapMode: one.room < 0 ? Text.NoWrap : Text.WrapAnywhere
            HoverHandler { id: link; enabled: one.page !== ""; cursorShape: Qt.PointingHandCursor }
            TapHandler { enabled: one.page !== ""; onTapped: Qt.openUrlExternally(one.page) }
        }
    }

    // "⋯ N more lines" under a folded block, "collapse" under an open one.
    component Expand: Label {
        id: expand
        property int more: 0
        property bool expanded: false
        signal toggled()
        text: expanded ? "collapse" : "⋯ " + more + " more lines"
        color: expandHover.hovered ? Theme.t1 : Theme.t3
        font.family: Theme.mono
        font.pixelSize: Math.round(Theme.fine(10.5))
        font.letterSpacing: Theme.tight(Theme.fine(10.5), true)
        font.underline: expandHover.hovered
        HoverHandler { id: expandHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: expand.toggled() }
    }

    // A card's head (`tv-head`): its state's mark, its name, what it is about on one line, the chevron; a click opens
    // or folds it, and `tip` (the model's intent) is its tooltip. A group's card (ToolGroup.qml) has the same.
    component Head: Rectangle {
        id: head
        property string status: "ok"
        property string name: ""
        property var runs: []
        property bool open: false
        property string tip: ""
        signal tapped()
        implicitHeight: 27
        color: headHover.hovered ? Theme.faded(Theme.t1, 0.04) : "transparent"
        Accessible.role: Accessible.Button
        Accessible.name: head.name + " " + Tools.textOf(head.runs)
        ToolTip.visible: headHover.hovered && head.tip !== ""
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: head.tip
        HoverHandler { id: headHover; cursorShape: Qt.PointingHandCursor }
        TapHandler { onTapped: head.tapped() }
        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 10
            anchors.rightMargin: 10
            spacing: 8
            StatusMark { status: head.status }
            Label {
                text: head.name
                color: Theme.t2
                font.family: Theme.mono
                font.pixelSize: Theme.px(11)
                font.letterSpacing: 0.22
                font.weight: Font.DemiBold
            }
            Item {
                Layout.fillWidth: true
                implicitHeight: summary.implicitHeight
                clip: true
                RunLine {
                    id: summary
                    runs: head.runs
                    baseInk: Theme.t2
                }
            }
            // The web's chevron (`.tv-chev`): a 7 px corner of two 1.5 px faint lines, pointing right, down when open.
            Item {
                Layout.preferredWidth: 7
                Layout.preferredHeight: 7
                Layout.leftMargin: 2
                rotation: head.open ? 45 : -45
                Behavior on rotation { NumberAnimation { duration: 150 } }
                Rectangle { x: 5.5; width: 1.5; height: 7; color: Theme.t3 }
                Rectangle { y: 5.5; width: 7; height: 1.5; color: Theme.t3 }
            }
        }
    }

    // A state's mark (`tv-status`, `tv-spin`): a dot, green done, red failed, faint waiting; running, a ring turning.
    component StatusMark: Item {
        id: mark
        property string status: "ok"
        implicitWidth: 7
        implicitHeight: 9
        Rectangle {
            visible: mark.status !== "run"
            anchors.centerIn: parent
            width: 7
            height: 7
            radius: 3.5
            color: mark.status === "ok" ? Theme.ok : mark.status === "err" ? Theme.bad : Theme.t3
        }
        Canvas {
            id: spinner
            visible: mark.status === "run"
            anchors.centerIn: parent
            width: 9
            height: 9
            onPaint: {
                const context = getContext("2d")
                context.reset()
                context.lineWidth = 1.5
                context.strokeStyle = Theme.faded(Theme.t3, 0.5)
                context.beginPath()
                context.arc(4.5, 4.5, 3.75, 0, Math.PI * 2)
                context.stroke()
                context.strokeStyle = Theme.accentInk
                context.beginPath()
                context.arc(4.5, 4.5, 3.75, -Math.PI * 0.75, -Math.PI * 0.25)
                context.stroke()
            }
            RotationAnimation on rotation {
                running: spinner.visible
                from: 0
                to: 360
                duration: 700
                loops: Animation.Infinite
            }
        }
    }
}
