import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The chat open in the window: its rows as the web app draws them (`omp_core::view`, from the same rows as the web's
// `rows.ts`), in a column as wide as the web app's (760 px), and the message box under them. The list is kept in step
// with the rows by key, so a row keeps its place and height while a reply streams into it; it stays at the end while
// the reader is there, and stays put once they scroll up.
Rectangle {
    id: view
    required property var session

    radius: 10
    color: Theme.panel
    border.color: Theme.l1

    readonly property int column: 760

    ListModel { id: rowsModel }

    // The rows, kept by key: a row whose JSON changed is set in place, a new key inserted, a gone one removed.
    function sync(text) {
        let rows = []
        try {
            rows = JSON.parse(text || "[]")
        } catch (error) {
            rows = []
        }
        for (let at = 0; at < rows.length; at++) {
            const row = rows[at]
            const json = JSON.stringify(row)
            if (at < rowsModel.count && rowsModel.get(at).key === row.key) {
                if (rowsModel.get(at).json !== json) rowsModel.set(at, { key: row.key, json: json })
                continue
            }
            let found = -1
            for (let later = at + 1; later < rowsModel.count; later++) {
                if (rowsModel.get(later).key === row.key) { found = later; break }
            }
            if (found >= 0) {
                rowsModel.remove(at, found - at)
                if (rowsModel.get(at).json !== json) rowsModel.set(at, { key: row.key, json: json })
            } else {
                rowsModel.insert(at, { key: row.key, json: json })
            }
        }
        if (rowsModel.count > rows.length) rowsModel.remove(rows.length, rowsModel.count - rows.length)
    }

    Connections {
        target: view.session
        function onTranscriptChanged() { view.sync(view.session.transcript) }
        function onChatIdChanged() {
            transcript.follow = true
            box.forceActiveFocus()
        }
    }
    // The message box takes the keys when a chat opens, as the web app's does.
    Component.onCompleted: sync(session.transcript)
    function focusBox() { box.forceActiveFocus() }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 1
        spacing: 0

        ListView {
            id: transcript
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            model: rowsModel
            spacing: 14
            topMargin: 20
            bottomMargin: 20
            boundsBehavior: Flickable.StopAtBounds
            // At the end while the reader is there; a scroll up lets go of it, back at the end takes it again.
            property bool follow: true
            onMovementEnded: follow = atYEnd
            onContentHeightChanged: if (follow) Qt.callLater(positionViewAtEnd)
            onCountChanged: if (follow) Qt.callLater(positionViewAtEnd)
            ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: 8 }

            delegate: Item {
                id: slot
                required property string json
                readonly property var row: JSON.parse(json)
                width: ListView.view.width
                height: body.height
                Loader {
                    id: body
                    width: Math.min(view.column, slot.width - 48)
                    anchors.horizontalCenter: parent.horizontalCenter
                    property var row: slot.row
                    sourceComponent: {
                        switch (slot.row.kind) {
                        case "user": return userRow
                        case "assistant": return assistantRow
                        case "group": return groupRow
                        case "tools": return groupRow
                        case "working": return workingRow
                        case "shell": return shellRow
                        case "failure": return lineRow
                        case "notice": return lineRow
                        default: return lineRow
                        }
                    }
                }
            }

            Label {
                anchors.centerIn: parent
                visible: rowsModel.count === 0
                width: Math.min(view.column, parent.width - 48)
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.WordWrap
                color: Theme.t3
                font.pixelSize: Theme.body
                text: view.session.chatState === "opening" ? "Opening the chat…"
                    : view.session.chatState === "failed" ? view.session.chatProblem
                    : view.session.chatId === "" ? "A new chat: write what you want below." : ""
            }
        }

        // The message box: Enter sends, Shift+Enter starts a new line. While omp works, a message steers its reply.
        ColumnLayout {
            Layout.fillWidth: true
            Layout.maximumWidth: view.column
            Layout.alignment: Qt.AlignHCenter
            Layout.leftMargin: 24
            Layout.rightMargin: 24
            Layout.bottomMargin: 16
            spacing: 6

            Label {
                Layout.fillWidth: true
                visible: view.session.chatProblem !== "" && view.session.chatState === "open"
                text: view.session.chatProblem
                color: Theme.bad
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }

            Rectangle {
                Layout.fillWidth: true
                implicitHeight: Math.min(240, box.implicitHeight + 16)
                radius: 14
                color: Theme.card
                border.color: box.activeFocus ? Theme.l4 : Theme.l3

                RowLayout {
                    anchors.fill: parent
                    anchors.margins: 8
                    anchors.leftMargin: 14
                    spacing: 8

                    ScrollView {
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        TextArea {
                            id: box
                            placeholderText: view.session.working ? "Steer the reply…" : "Message omp"
                            Accessible.name: "Message"
                            wrapMode: TextEdit.Wrap
                            color: Theme.t1
                            placeholderTextColor: Theme.t3
                            selectionColor: Theme.accentFill
                            selectedTextColor: "#ffffff"
                            font.pixelSize: Theme.body
                            background: null
                            padding: 4
                            Keys.onReturnPressed: (event) => {
                                if (event.modifiers & Qt.ShiftModifier) {
                                    event.accepted = false
                                    return
                                }
                                sendButton.clicked()
                            }
                        }
                    }

                    Button {
                        id: sendButton
                        Layout.alignment: Qt.AlignBottom
                        implicitWidth: 32
                        implicitHeight: 32
                        enabled: box.text.trim() !== "" && view.session.state === "connected"
                        Accessible.name: view.session.working ? "Steer" : "Send"
                        onClicked: {
                            if (!enabled) return
                            view.session.send(box.text)
                            box.text = ""
                            transcript.follow = true
                        }
                        contentItem: Label {
                            text: "↑"
                            color: sendButton.enabled ? "#ffffff" : Theme.t3
                            font.pixelSize: 16
                            font.weight: Font.DemiBold
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            radius: 16
                            color: sendButton.enabled ? Theme.accentFill : Theme.chip
                        }
                    }
                }
            }
        }
    }

    // —— Rows ——

    // Your message: a bubble at the right, as the web app's Tern turn.
    Component {
        id: userRow
        Item {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            height: bubble.height
            Rectangle {
                id: bubble
                anchors.right: parent.right
                width: Math.min(parent.width * 0.8, words.implicitWidth + 32)
                height: words.implicitHeight + 20
                radius: 14
                color: Theme.raise
                TextEdit {
                    id: words
                    anchors.fill: parent
                    anchors.margins: 10
                    anchors.leftMargin: 16
                    anchors.rightMargin: 16
                    readOnly: true
                    selectByMouse: true
                    wrapMode: Text.Wrap
                    textFormat: TextEdit.PlainText
                    text: r.row.markdown
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    selectionColor: Theme.accentFill
                }
            }
        }
    }

    // A reply: its thinking folded to one line, its words as Markdown, each call it made on a line of its own.
    Component {
        id: assistantRow
        ColumnLayout {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            spacing: 8
            property bool thinkingOpen: false

            RowLayout {
                visible: r.row.thinking !== ""
                spacing: 6
                Label {
                    text: (r.thinkingOpen ? "▾ " : "▸ ") + "Thinking"
                    color: Theme.t3
                    font.pixelSize: 13
                    TapHandler { onTapped: r.thinkingOpen = !r.thinkingOpen }
                }
            }
            Label {
                Layout.fillWidth: true
                visible: r.row.thinking !== "" && r.thinkingOpen
                text: r.row.thinking
                color: Theme.t3
                font.pixelSize: 13
                wrapMode: Text.Wrap
            }
            TextEdit {
                Layout.fillWidth: true
                visible: r.row.markdown !== ""
                readOnly: true
                selectByMouse: true
                wrapMode: Text.Wrap
                textFormat: TextEdit.MarkdownText
                text: r.row.markdown
                color: Theme.t1
                font.pixelSize: Theme.body + 1
                selectionColor: Theme.accentFill
            }
            Repeater {
                model: r.row.calls
                delegate: CallLine { required property var modelData; call: modelData }
            }
            Label {
                visible: r.row.stopped === true
                text: "Stopped"
                color: Theme.t3
                font.pixelSize: 12
            }
        }
    }

    // A run of tool calls as one card: its title (the last lead-in, or how many calls), open to see each call.
    Component {
        id: groupRow
        Rectangle {
            id: card
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            height: cardColumn.implicitHeight + 16
            radius: 10
            color: Theme.card
            border.color: Theme.l2
            property bool open: card.row.kind === "tools"
            readonly property bool busy: card.row.busy === true || card.row.kind === "tools"
                                         || (card.row.calls || []).some(call => call.state === "running")

            ColumnLayout {
                id: cardColumn
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: 8
                anchors.leftMargin: 12
                spacing: 4

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    Rectangle {
                        width: 6
                        height: 6
                        radius: 3
                        color: card.busy ? Theme.live : Theme.ok
                        SequentialAnimation on opacity {
                            running: card.busy
                            loops: Animation.Infinite
                            NumberAnimation { to: 0.3; duration: 600 }
                            NumberAnimation { to: 1; duration: 600 }
                        }
                    }
                    Label {
                        Layout.fillWidth: true
                        text: card.row.title || "Running " + (card.row.calls || []).length + " tools"
                        color: Theme.t2
                        font.pixelSize: 13
                        elide: Text.ElideRight
                    }
                    Label {
                        text: (card.row.calls || []).length + " calls " + (card.open ? "▾" : "▸")
                        color: Theme.t3
                        font.pixelSize: 12
                    }
                    TapHandler { onTapped: card.open = !card.open }
                }
                Repeater {
                    model: card.open ? card.row.calls : []
                    delegate: CallLine { required property var modelData; call: modelData }
                }
            }
        }
    }

    // omp works: "Thinking…" with its dots.
    Component {
        id: workingRow
        Label {
            text: "Thinking…"
            color: Theme.t3
            font.pixelSize: 13
            SequentialAnimation on opacity {
                loops: Animation.Infinite
                NumberAnimation { to: 0.4; duration: 700 }
                NumberAnimation { to: 1; duration: 700 }
            }
        }
    }

    // A `!` or `$` run: what was run and what it printed.
    Component {
        id: shellRow
        Rectangle {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            height: shellColumn.implicitHeight + 16
            radius: 10
            color: Theme.codeBg
            border.color: Theme.l2
            ColumnLayout {
                id: shellColumn
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: 8
                anchors.leftMargin: 12
                spacing: 4
                Label {
                    Layout.fillWidth: true
                    text: (r.row.method === "python" ? "$ " : "! ") + r.row.input
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: 13
                    wrapMode: Text.WrapAnywhere
                }
                Label {
                    Layout.fillWidth: true
                    visible: r.row.output !== ""
                    text: r.row.output
                    color: Theme.t2
                    font.family: Theme.mono
                    font.pixelSize: 12
                    wrapMode: Text.WrapAnywhere
                    maximumLineCount: 30
                    elide: Text.ElideRight
                }
                Label {
                    text: r.row.running ? "Running…"
                        : r.row.cancelled ? "Stopped"
                        : r.row.exitCode === null || r.row.exitCode === 0 ? "" : "Exit " + r.row.exitCode
                    visible: text !== ""
                    color: r.row.exitCode ? Theme.bad : Theme.t3
                    font.pixelSize: 12
                }
            }
        }
    }

    // A note, a notice or a failure: one line of its own.
    Component {
        id: lineRow
        Label {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            wrapMode: Text.Wrap
            horizontalAlignment: r.row.kind === "note" ? Text.AlignHCenter : Text.AlignLeft
            text: (r.row.kind === "failure" ? "⚠ " : "") + (r.row.text || "")
            color: r.row.kind === "failure" || r.row.level === "error" ? Theme.bad : Theme.t3
            font.pixelSize: 13
        }
    }

    // A call on one line: its state's mark, its tool and what it works on.
    component CallLine: RowLayout {
        property var call
        width: parent ? parent.width : 0
        spacing: 8
        Label {
            text: call.state === "failed" ? "✕" : call.state === "running" ? "●" : "✓"
            color: call.state === "failed" ? Theme.bad : call.state === "running" ? Theme.live : Theme.t3
            font.pixelSize: 11
        }
        Label {
            Layout.fillWidth: true
            text: call.summary
            color: Theme.t2
            font.family: Theme.mono
            font.pixelSize: 12
            elide: Text.ElideRight
        }
    }
}
