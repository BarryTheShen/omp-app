import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "palette.mjs" as P

// The palette (Ctrl+K), as the web app's (`apps/ui/src/palette/Palette.tsx`): one field over the app's commands and
// omp's, the folder's files, the chats and the models, each a scope, "All" by default. Each row shows its words, a
// detail and its key; ↑ and ↓ move, Enter runs the row, Esc closes. What shows follows the web's rules (`palette.mjs`).
// `rows` are given by the window, each with its `run`; `searched` asks the window for the files and the chats by
// meaning the words find. Each opening starts afresh: all scopes, nothing typed.
Popup {
    id: paletteBox
    objectName: "palette"
    property var rows: []
    property string folder: ""
    property string query: ""
    property string scope: "All"
    property int active: 0
    signal searched(string query, string scope)

    readonly property var groups: P.groupsOf(rows, scope, query)
    readonly property var shown: P.shownRows(groups)
    // The list's lines: each group's heading, its rows and its notes.
    readonly property var lines: {
        const out = []
        for (const group of groups) {
            out.push({ kind: "heading", text: group.group })
            for (const row of group.shown) out.push({ kind: "row", id: row.key, text: row.label, detail: row.detail ?? "", keys: row.keys ?? "" })
            if (group.more > 0) out.push({ kind: "note", text: P.moreText(group.more, query) })
            const hint = group.group === "Commands" ? P.typedHint(scope, query) : ""
            if (hint !== "") out.push({ kind: "note", text: hint })
        }
        return out
    }
    readonly property string activeId: shown[active] === undefined ? "" : shown[active].key
    function lineOf() {
        return lines.findIndex((line) => line.kind === "row" && line.id === activeId)
    }
    /** What is typed, sought once for the keys that came together. */
    function take() { query = field.text }
    // The row runs once the palette has let go of the keys, so it can move them (into the box, a panel).
    function run(row) {
        if (row === undefined) return
        close()
        Qt.callLater(row.run)
    }
    /** Enter: the first row of what is typed by now, should the last letter not have been sought yet. */
    function runActive() {
        take()
        run(shown[active])
    }
    function move(step) {
        take()
        if (shown.length === 0) return
        active = Math.max(0, Math.min(shown.length - 1, active + step))
        list.positionViewAtIndex(lineOf(), ListView.Contain)
    }
    onQueryChanged: { active = 0; searched(query, scope) }
    onScopeChanged: { active = 0; searched(query, scope) }
    onOpened: {
        field.text = ""
        query = ""
        scope = "All"
        active = 0
        field.forceActiveFocus()
    }

    modal: true
    Overlay.modal: Scrim {}
    focus: true
    padding: 0
    width: Math.min(576, (parent ? parent.width : 600) - 32)
    x: parent ? (parent.width - width) / 2 : 0
    y: parent ? parent.height / 4 : 0
    background: PopSurface {}

    // A popup is no Item, so its content carries the dialog's role and name.
    contentItem: ColumnLayout {
        spacing: 0
        Accessible.role: Accessible.Dialog
        Accessible.name: "Palette"
        // The search line (`InputGroup`, 32 px, a faint rule, radius 8): the magnifier, then the field in 13 px.
        TextField {
            id: field
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.topMargin: 8
            leftPadding: 31
            rightPadding: 8
            topPadding: 0
            bottomPadding: 0
            placeholderText: "Search commands, files, chats and models"
            Accessible.name: "Search the palette"
            color: Theme.t1
            placeholderTextColor: Theme.t3
            selectionColor: Theme.accentFill
            font.pixelSize: Theme.body
            verticalAlignment: TextInput.AlignVCenter
            background: Rectangle {
                implicitHeight: 32
                radius: Theme.radius(8)
                color: "transparent"
                border.color: Theme.faded(Theme.t1, 0.045)
                Icon { x: 9; anchors.verticalCenter: parent.verticalCenter; shape: "search"; size: 16; color: Theme.t3 }
            }
            onTextEdited: Qt.callLater(paletteBox.take)
            Keys.onUpPressed: paletteBox.move(-1)
            Keys.onDownPressed: paletteBox.move(1)
            // Home and End go to the first and the last row, as the web's palette (cmdk) has them, not along the text.
            Keys.onPressed: (event) => {
                if (event.modifiers !== Qt.NoModifier) return
                if (event.key === Qt.Key_Home) paletteBox.move(-Infinity)
                else if (event.key === Qt.Key_End) paletteBox.move(Infinity)
                else return
                event.accepted = true
            }
            Keys.onReturnPressed: paletteBox.runActive()
            Keys.onEnterPressed: paletteBox.runActive()
            Keys.onEscapePressed: paletteBox.close()
        }
        // The scopes, as the web's toggle row: 24 px, 12 px medium, the chosen one on a 7 % white fill.
        RowLayout {
            Layout.leftMargin: 12
            Layout.rightMargin: 12
            Layout.topMargin: 8
            Layout.bottomMargin: 4
            spacing: 8
            Repeater {
                model: P.SCOPES
                ToolButton {
                    id: scopeButton
                    required property string modelData
                    text: modelData
                    implicitHeight: 24
                    leftPadding: 8
                    rightPadding: 8
                    topPadding: 0
                    bottomPadding: 0
                    Accessible.role: Accessible.PageTab
                    Accessible.name: modelData
                    onClicked: {
                        paletteBox.scope = modelData
                        field.forceActiveFocus()
                    }
                    contentItem: Label {
                        text: scopeButton.text
                        color: Theme.t1
                        font.pixelSize: Theme.small
                        font.weight: Font.Medium
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        radius: Theme.radius(6)
                        color: paletteBox.scope === scopeButton.modelData ? Theme.faded(Theme.t1, 0.07)
                            : scopeButton.hovered ? Theme.faded(Theme.t1, 0.04) : "transparent"
                    }
                }
            }
        }
        ListView {
            id: list
            SmoothScroll {}
            Layout.fillWidth: true
            KeyedRows {
                id: lineRows
                view: list
                items: paletteBox.lines
                keyOf: (line) => line.kind + " " + (line.id ?? line.text)
            }
            // By the lines there are: they are made a few at a time.
            readonly property real tall: paletteBox.lines.reduce((sum, line) => sum + tallOf(line.kind), 0)
            function tallOf(kind) { return kind === "row" ? 30 : kind === "heading" ? 28 : 24 }
            Layout.preferredHeight: Math.min(tall, (paletteBox.parent ? paletteBox.parent.height : 600) * 0.5)
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            model: lineRows.model
            ScrollBar.vertical: AppScrollBar {}
            delegate: Item {
                id: line
                required property string json
                readonly property var said: JSON.parse(json)
                readonly property bool isRow: said.kind === "row"
                readonly property bool lit: isRow && said.id === paletteBox.activeId
                function place() { return paletteBox.shown.findIndex((row) => row.key === said.id) }
                width: list.width
                implicitHeight: list.tallOf(said.kind)
                Label {
                    visible: !line.isRow
                    anchors.left: parent.left
                    anchors.leftMargin: 16
                    anchors.verticalCenter: parent.verticalCenter
                    text: line.isRow ? "" : line.said.text
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    font.weight: line.said.kind === "heading" ? Font.Medium : Font.Normal
                }
                Rectangle {
                    visible: line.isRow
                    anchors.fill: parent
                    anchors.leftMargin: 8
                    anchors.rightMargin: 8
                    radius: Theme.radius(8)
                    color: line.lit ? Theme.faded(Theme.t1, 0.07) : "transparent"
                    Accessible.role: Accessible.ListItem
                    Accessible.name: line.isRow ? line.said.text : ""
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 8
                        Label {
                            Layout.maximumWidth: parent.width * 0.6
                            text: line.isRow ? line.said.text : ""
                            color: Theme.t1
                            font.pixelSize: Theme.px(13)
                            elide: Text.ElideRight
                        }
                        Label {
                            Layout.fillWidth: true
                            text: line.said.detail ?? ""
                            color: line.lit ? Theme.t2 : Theme.t3
                            font.pixelSize: Theme.px(12)
                            elide: Text.ElideRight
                        }
                        Rectangle {
                            visible: keysLabel.text !== ""
                            implicitWidth: keysLabel.implicitWidth + 8
                            implicitHeight: 18
                            radius: Theme.radius(3)
                            color: "transparent"
                            border.color: Theme.l2
                            Label {
                                id: keysLabel
                                anchors.centerIn: parent
                                text: line.said.keys ?? ""
                                color: Theme.t2
                                font.family: Theme.mono
                                font.pixelSize: Theme.px(11)
                            }
                        }
                    }
                    HoverHandler { onHoveredChanged: if (hovered && line.isRow) paletteBox.active = line.place() }
                    TapHandler { onTapped: paletteBox.run(paletteBox.shown[line.place()]) }
                }
            }
        }
        Label {
            visible: paletteBox.shown.length === 0
            Layout.fillWidth: true
            Layout.margins: 14
            text: P.emptyText(paletteBox.scope, paletteBox.query, paletteBox.folder)
            color: Theme.t3
            font.pixelSize: Theme.px(13)
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        // The web's keys line: arrows as text, Enter as its icon.
        Row {
            Layout.leftMargin: 12
            Layout.topMargin: 6
            Layout.bottomMargin: 6
            spacing: 4
            Label { anchors.verticalCenter: parent.verticalCenter; text: "↑↓ navigate ·"; color: Theme.t3; font.pixelSize: Theme.px(12) }
            Icon { anchors.verticalCenter: parent.verticalCenter; shape: "corner-down-left"; size: 12; color: Theme.t3 }
            Label { anchors.verticalCenter: parent.verticalCenter; text: "run · esc close"; color: Theme.t3; font.pixelSize: Theme.px(12) }
        }
    }
}
