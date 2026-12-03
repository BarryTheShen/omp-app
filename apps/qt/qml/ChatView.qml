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
    // The calls whose output is open, by call id: kept here, as a streaming row rebuilds its call lines.
    property var openCalls: ({})
    function toggleCall(id) {
        const next = Object.assign({}, openCalls)
        next[id] = !next[id]
        openCalls = next
    }
    // What omp waits on (the session's dialogs), the one being answered, and a tool's approval when that is first.
    readonly property var asks: {
        try {
            return JSON.parse(session.asks || "[]")
        } catch (error) {
            return []
        }
    }
    property string answering: ""
    readonly property var approval: asks.length > 0 && asks[0].method === "ui.approve" ? asks[0] : null
    // An Edit runs: no other Edit until its text is back in the box (or it failed).
    property bool editing: false

    // The clipboard, through a text field of its own (Qt Quick has no clipboard type).
    TextEdit { id: clipboard; visible: false }

    // The web app's keys for the box's controls: Alt+P opens the model menu, Alt+Shift+P turns plan mode on or off.
    Shortcut {
        sequences: ["Alt+P"]
        enabled: view.session.chatId !== ""
        onActivated: modelChip.clicked()
    }
    Shortcut {
        sequences: ["Alt+Shift+P"]
        enabled: planChip.status !== null && planChip.status.available === true
        onActivated: view.session.setPlanMode(!planChip.status.enabled)
    }
    function copyText(text) {
        clipboard.text = text
        clipboard.selectAll()
        clipboard.copy()
        clipboard.text = ""
    }

    ListModel { id: rowsModel }

    // The rows, kept by key: a row whose JSON changed is set in place, a new key inserted, a gone one removed. A key the
    // list does not hold yet is inserted without a search, so a window of older rows goes in front in one pass.
    function sync(text) {
        let rows = []
        try {
            rows = JSON.parse(text || "[]")
        } catch (error) {
            rows = []
        }
        const held = new Set()
        for (let index = 0; index < rowsModel.count; index++) held.add(rowsModel.get(index).key)
        const firstBefore = rowsModel.count > 0 ? rowsModel.get(0).key : null
        const anchor = transcript.follow ? null : onScreen()
        for (let at = 0; at < rows.length; at++) {
            const row = rows[at]
            const json = JSON.stringify(row)
            if (at < rowsModel.count && rowsModel.get(at).key === row.key) {
                if (rowsModel.get(at).json !== json) rowsModel.set(at, { key: row.key, json: json })
                continue
            }
            let found = -1
            if (held.has(row.key)) {
                for (let later = at + 1; later < rowsModel.count; later++) {
                    if (rowsModel.get(later).key === row.key) { found = later; break }
                }
            }
            if (found >= 0) {
                rowsModel.remove(at, found - at)
                if (rowsModel.get(at).json !== json) rowsModel.set(at, { key: row.key, json: json })
            } else {
                rowsModel.insert(at, { key: row.key, json: json })
            }
        }
        if (rowsModel.count > rows.length) rowsModel.remove(rows.length, rowsModel.count - rows.length)
        // Older rows went in front while the reader is up in the chat: the row they were reading stays where it was
        // (at the very top the list itself would show the new rows and push it down).
        if (anchor !== null && firstBefore !== null && rowsModel.count > 0 && rowsModel.get(0).key !== firstBefore)
            putBack(anchor)
    }

    // The first row on screen, by key, and how far its top is from the view's top.
    function onScreen() {
        for (let y = transcript.contentY; y < transcript.contentY + transcript.height; y += 8) {
            const index = transcript.indexAt(transcript.width / 2, y)
            if (index < 0) continue
            const item = transcript.itemAtIndex(index)
            return { key: rowsModel.get(index).key, offset: item ? item.y - transcript.contentY : 0 }
        }
        return null
    }

    function putBack(anchor) {
        for (let index = 0; index < rowsModel.count; index++) {
            if (rowsModel.get(index).key !== anchor.key) continue
            transcript.positionViewAtIndex(index, ListView.Beginning)
            transcript.contentY -= anchor.offset
            return
        }
    }

    Connections {
        target: view.session
        function onTranscriptChanged() { view.sync(view.session.transcript) }
        function onChatIdChanged() {
            transcript.follow = true
            box.forceActiveFocus()
        }
        // An answer taken (its card went) or refused (the problem says why): the card can be answered again.
        function onAsksChanged() { view.answering = "" }
        function onChatProblemChanged() {
            view.answering = ""
            view.editing = false
        }
        // Stop gave back the messages still queued, or an Edit its message: they are in the box again.
        function onRestored(text) {
            view.editing = false
            box.text = text
            box.cursorPosition = text.length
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
            // At the end while the reader is there; a scroll up (by wheel, drag or the bar) lets go of it, back at the
            // end takes it again. Near the top the next older messages are read; the list keeps the rows on screen in
            // place when they arrive above them.
            property bool follow: true
            onMovementEnded: follow = atYEnd
            onContentYChanged: {
                if (bar.pressed)
                    follow = atYEnd
                if (contentY - originY < 400 && count > 0 && view.session.hasOlder && !view.session.loadingOlder)
                    view.session.loadOlder()
            }
            onContentHeightChanged: if (follow) Qt.callLater(positionViewAtEnd)
            onCountChanged: if (follow) Qt.callLater(positionViewAtEnd)
            ScrollBar.vertical: ScrollBar { id: bar; policy: ScrollBar.AsNeeded; width: 8 }
            header: Item {
                width: ListView.view.width
                height: view.session.hasOlder ? 32 : 0
                Label {
                    anchors.centerIn: parent
                    visible: view.session.hasOlder
                    text: view.session.loadingOlder ? "Loading older messages…" : "Older messages"
                    color: Theme.t3
                    font.pixelSize: 12
                }
            }
            // Why the chat could not open, under its messages, with what to do: Try again, or New chat when opening it
            // again would fail the same way (the web app's notice, `openFailure.ts`).
            footer: Item {
                width: ListView.view.width
                height: failure.visible ? failure.height + 16 : 0
                Rectangle {
                    id: failure
                    visible: view.session.chatState === "failed"
                    anchors.horizontalCenter: parent.horizontalCenter
                    anchors.bottom: parent.bottom
                    width: Math.min(view.column, parent.width - 48)
                    height: failureColumn.implicitHeight + 20
                    radius: 10
                    color: Theme.card
                    border.color: Theme.bad
                    ColumnLayout {
                        id: failureColumn
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: 10
                        anchors.leftMargin: 14
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            text: view.session.chatProblem
                            color: Theme.t1
                            font.pixelSize: 13
                            wrapMode: Text.Wrap
                        }
                        Button {
                            id: failureAction
                            visible: view.session.chatAction !== ""
                            text: view.session.chatAction === "new-chat" ? "New chat" : "Try again"
                            onClicked: view.session.chatAction === "new-chat" ? view.session.newChat() : view.session.reopen()
                            contentItem: Label {
                                text: failureAction.text
                                color: Theme.t1
                                font.pixelSize: 13
                                horizontalAlignment: Text.AlignHCenter
                            }
                            background: Rectangle {
                                implicitHeight: 28
                                implicitWidth: 96
                                radius: 6
                                color: failureAction.hovered ? Theme.l2 : Theme.chip
                                border.color: Theme.l3
                            }
                        }
                    }
                }
            }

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
                        case "custom": return customRow
                        case "divider": return dividerRow
                        case "marker": return dividerRow
                        default: return lineRow
                        }
                    }
                }
            }

            Label {
                anchors.centerIn: parent
                visible: rowsModel.count === 0 && view.session.chatState !== "failed"
                width: Math.min(view.column, parent.width - 48)
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.WordWrap
                color: Theme.t3
                font.pixelSize: Theme.body
                text: view.session.chatState === "opening" && view.session.chatId !== "" ? "Opening the chat…"
                    : "A new chat: write what you want below."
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

            // What omp waits on: the oldest dialog, one at a time (the web app's `HostRequests`).
            AskCard {
                id: askCard
                Layout.fillWidth: true
                visible: view.asks.length > 0
                request: view.asks.length > 0 ? view.asks[0] : ({ id: "", method: "", params: {}, title: "" })
                waiting: Math.max(0, view.asks.length - 1)
                maxHeight: view.height * 0.55
                busy: view.answering !== "" && view.answering === request.id
                onAnswered: (answer) => {
                    view.answering = request.id
                    view.session.answer(request.id, JSON.stringify(answer))
                }
            }

            // The message box as the web app's on a computer: the text, and under it a row with the chat's model and
            // thinking level, what went wrong (its status), and Send at its end.
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: boxColumn.implicitHeight + 12
                radius: 14
                color: Theme.card
                border.color: box.activeFocus ? Theme.l4 : Theme.l3

                ColumnLayout {
                    id: boxColumn
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: 6
                    spacing: 2

                    ScrollView {
                        Layout.fillWidth: true
                        Layout.leftMargin: 8
                        Layout.rightMargin: 4
                        Layout.preferredHeight: Math.min(200, Math.max(30, box.implicitHeight))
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
                                // Ctrl+Enter approves the tool omp asks about (once), as the web app's box does.
                                if ((event.modifiers & Qt.ControlModifier) && view.approval !== null) {
                                    askCard.answered("once")
                                    return
                                }
                                if (event.modifiers & Qt.ShiftModifier) {
                                    event.accepted = false
                                    return
                                }
                                sendButton.clicked()
                            }
                            // Esc denies the tool omp asks about; else it stops omp's reply, as omp's Escape does.
                            Keys.onEscapePressed: (event) => {
                                if (view.approval !== null) askCard.answered("deny")
                                else if (view.session.working) view.session.stop(box.text)
                                else event.accepted = false
                            }
                        }
                    }

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        ModelChip { id: modelChip; session: view.session }
                        ThinkingChip { session: view.session }
                        PlanChip { id: planChip; session: view.session }
                        Label {
                            Layout.fillWidth: true
                            horizontalAlignment: Text.AlignRight
                            visible: view.session.chatState === "open"
                            text: view.session.chatProblem
                            color: Theme.bad
                            font.pixelSize: 12
                            elide: Text.ElideRight
                            ToolTip.visible: problemHover.hovered && truncated
                            ToolTip.text: text
                            HoverHandler { id: problemHover }
                        }
                        Item { Layout.fillWidth: true; visible: view.session.chatState !== "open" }

                        // Send; while omp works it steers the reply, and with nothing typed it is Stop.
                        Button {
                            id: sendButton
                            readonly property bool stops: view.session.working && box.text.trim() === ""
                            implicitWidth: 32
                            implicitHeight: 32
                            enabled: view.session.state === "connected" && (stops || box.text.trim() !== "")
                            Accessible.name: stops ? "Stop" : view.session.working ? "Steer" : "Send"
                            ToolTip.visible: hovered
                            ToolTip.text: stops ? "Stop  Esc" : view.session.working ? "Steer the reply  Enter" : "Send  Enter"
                            onClicked: {
                                if (!enabled) return
                                if (stops) {
                                    view.session.stop(box.text)
                                    return
                                }
                                view.session.send(box.text)
                                box.text = ""
                                transcript.follow = true
                            }
                            contentItem: Label {
                                text: sendButton.stops ? "■" : "↑"
                                color: sendButton.enabled ? "#ffffff" : Theme.t3
                                font.pixelSize: sendButton.stops ? 12 : 16
                                font.weight: Font.DemiBold
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }
                            background: Rectangle {
                                radius: 16
                                color: !sendButton.enabled ? Theme.chip : sendButton.stops ? Theme.t2 : Theme.accentFill
                            }
                        }
                    }
                }
            }
        }
    }

    // —— Rows ——

    // Your message: a bubble at the right, as the web app's Tern turn, with Copy and Edit under it while the pointer is
    // on it (`MessageActions.tsx`); Edit once omp has saved the message and while omp is idle.
    Component {
        id: userRow
        Item {
            id: r
            readonly property var row: parent ? parent.row : ({})
            readonly property bool canEdit: r.row.editable === true && !view.session.working
                                            && view.session.chatState === "open" && !view.editing
            property bool copied: false
            width: parent ? parent.width : 0
            height: bubble.height + 30
            HoverHandler { id: messageHover }
            Timer { id: copiedFor; interval: 1500; onTriggered: r.copied = false }
            Row {
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                spacing: 2
                opacity: messageHover.hovered || copyButton.activeFocus || editButton.activeFocus ? 1 : 0
                MessageButton {
                    id: copyButton
                    glyph: r.copied ? "✓" : "copy"
                    label: r.copied ? "Copied" : "Copy this message"
                    onClicked: {
                        view.copyText(r.row.markdown)
                        r.copied = true
                        copiedFor.restart()
                    }
                }
                MessageButton {
                    id: editButton
                    visible: r.canEdit
                    glyph: "✎"
                    label: "Edit this message"
                    onClicked: {
                        view.editing = true
                        view.session.edit(r.row.entryId, box.text)
                    }
                }
            }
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
            // Another person's prompt in a shared chat: who wrote it, beside it.
            Label {
                anchors.right: bubble.left
                anchors.rightMargin: 8
                anchors.verticalCenter: bubble.verticalCenter
                visible: (r.row.from ?? "") !== ""
                text: r.row.from ?? ""
                color: Theme.t2
                font.pixelSize: 11
                leftPadding: 6
                rightPadding: 6
                topPadding: 2
                bottomPadding: 2
                background: Rectangle { radius: 4; color: Theme.l2 }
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
                delegate: CallLine { required property var modelData; call: modelData; holder: view }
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
                    delegate: CallLine { required property var modelData; call: modelData; holder: view }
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

    // One of omp's messages it shows, or a notice the app or a program put into the chat (`Note` and `JobNotice` of the
    // web app's transcript): its heading (a kind not known shows its type as a chip), processes a launch ended, and its
    // words; one longer than a short line starts folded to its heading and its first line, and a click opens it. A
    // finished background job shows its rows, and folds out what it delivered.
    Component {
        id: customRow
        ColumnLayout {
            id: r
            readonly property var row: parent ? parent.row : ({})
            readonly property bool job: r.row.jobs !== undefined && r.row.jobs.length > 0
            property bool open: false
            width: parent ? parent.width : 0
            spacing: 4
            RowLayout {
                Layout.fillWidth: true
                spacing: 6
                Label {
                    visible: r.row.chip !== ""
                    text: r.row.chip
                    color: Theme.t2
                    font.pixelSize: 11
                    font.family: Theme.mono
                    leftPadding: 5
                    rightPadding: 5
                    background: Rectangle { radius: 3; color: Theme.l2 }
                }
                Label { visible: r.row.folds; text: r.open ? "▾" : "▸"; color: Theme.t3; font.pixelSize: 11 }
                Label {
                    visible: !r.job && (r.row.folds || r.row.chip === "")
                    text: r.row.heading ?? ""
                    color: Theme.t2
                    font.pixelSize: 12
                    font.weight: Font.Medium
                }
                Label {
                    Layout.fillWidth: true
                    visible: !r.job && r.row.folds && !r.open
                    text: r.row.start
                    color: Theme.t3
                    font.pixelSize: 12
                    elide: Text.ElideRight
                }
                // A finished job's rows: what happened, its type and id, how long it ran.
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: r.job
                    spacing: 2
                    Repeater {
                        model: r.job ? r.row.jobs : []
                        Label {
                            required property var modelData
                            Layout.fillWidth: true
                            text: (modelData.tone === "err" ? "✕ " : "✓ ") + modelData.text + "  [" + modelData.type + "]  " + modelData.jobId
                                  + (modelData.duration !== undefined ? "  (" + modelData.duration + ")" : "")
                            color: modelData.tone === "err" ? Theme.bad : modelData.tone === "muted" ? Theme.t3 : Theme.t2
                            font.pixelSize: 12
                            elide: Text.ElideRight
                        }
                    }
                }
                TapHandler { enabled: r.row.folds; onTapped: r.open = !r.open }
                HoverHandler { enabled: r.row.folds; cursorShape: Qt.PointingHandCursor }
            }
            Repeater {
                model: r.row.rows ?? []
                Label {
                    required property var modelData
                    Layout.fillWidth: true
                    text: (modelData.tone === "err" ? "✕ " : "✓ ") + modelData.text + "  " + modelData.name
                          + (modelData.exit !== undefined ? "  (exit " + modelData.exit + ")" : "")
                          + (modelData.duration !== undefined ? "  (" + modelData.duration + ")" : "")
                    color: modelData.tone === "err" ? Theme.bad : Theme.t2
                    font.pixelSize: 12
                }
            }
            TextEdit {
                Layout.fillWidth: true
                visible: !r.job && r.row.body !== "" && (!r.row.folds || r.open)
                readOnly: true
                selectByMouse: true
                wrapMode: Text.Wrap
                textFormat: TextEdit.MarkdownText
                text: r.job ? "" : r.row.body
                color: Theme.t2
                font.pixelSize: 13
                selectionColor: Theme.accentFill
            }
            Rectangle {
                Layout.fillWidth: true
                visible: r.job && r.open && r.row.delivered !== ""
                implicitHeight: delivered.implicitHeight + 16
                radius: 6
                color: Theme.codeBg
                TextEdit {
                    id: delivered
                    x: 8
                    y: 8
                    width: parent.width - 16
                    readOnly: true
                    selectByMouse: true
                    wrapMode: Text.Wrap
                    textFormat: TextEdit.PlainText
                    text: r.row.delivered ?? ""
                    color: Theme.t2
                    font.family: Theme.mono
                    font.pixelSize: 12
                }
            }
        }
    }

    // A line across the transcript (compacted, a branch summary) or a small marker (the model or thinking level
    // changed), as the web app's dividers and markers.
    Component {
        id: dividerRow
        RowLayout {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            spacing: 8
            Rectangle { Layout.fillWidth: true; visible: r.row.kind === "divider"; implicitHeight: 1; color: Theme.l2 }
            Label {
                Layout.alignment: r.row.kind === "divider" ? Qt.AlignHCenter : Qt.AlignLeft
                text: r.row.text
                color: Theme.t3
                font.pixelSize: 11
                ToolTip.visible: (r.row.title ?? "") !== "" && dividerHover.hovered
                ToolTip.text: r.row.title ?? ""
                HoverHandler { id: dividerHover }
            }
            Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: r.row.kind === "divider" ? Theme.l2 : "transparent" }
        }
    }

    // A message's small button: its sign, its words as a tooltip and for screen readers. "copy" is drawn (two
    // overlapping sheets, the web app's icon): no font on a plain desktop has a sign for it.
    component MessageButton: ToolButton {
        id: action
        property string glyph: ""
        property string label: ""
        readonly property color ink: action.hovered ? Theme.t1 : Theme.t3
        implicitWidth: 28
        implicitHeight: 26
        Accessible.name: label
        ToolTip.visible: hovered
        ToolTip.text: label
        contentItem: Item {
            Label {
                anchors.centerIn: parent
                visible: action.glyph !== "copy"
                text: action.glyph
                color: action.ink
                font.pixelSize: 14
            }
            Item {
                anchors.centerIn: parent
                visible: action.glyph === "copy"
                width: 13
                height: 13
                Rectangle { x: 4; y: 0; width: 9; height: 9; radius: 2; color: "transparent"; border.color: action.ink; border.width: 1.5 }
                Rectangle { x: 0; y: 4; width: 9; height: 9; radius: 2; color: Theme.panel; border.color: action.ink; border.width: 1.5 }
            }
        }
        background: Rectangle { radius: 6; color: action.hovered ? Theme.l1 : "transparent" }
    }

    // A call on one line: its state's mark, its tool and what it works on; a click shows what it returned.
    component CallLine: ColumnLayout {
        id: line
        property var call
        // The chat view, which keeps which calls are open.
        property var holder
        readonly property bool open: holder !== null && holder !== undefined && holder.openCalls[call.id] === true
        Layout.fillWidth: true
        spacing: 4
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label {
                text: line.call.state === "failed" ? "✕" : line.call.state === "running" ? "●" : "✓"
                color: line.call.state === "failed" ? Theme.bad : line.call.state === "running" ? Theme.live : Theme.t3
                font.pixelSize: 11
            }
            Label {
                Layout.fillWidth: true
                text: line.call.summary
                color: callHover.hovered ? Theme.t1 : Theme.t2
                font.family: Theme.mono
                font.pixelSize: 12
                elide: Text.ElideRight
            }
            HoverHandler { id: callHover; enabled: line.call.output !== "" }
            TapHandler { enabled: line.call.output !== ""; onTapped: line.holder.toggleCall(line.call.id) }
        }
        Rectangle {
            Layout.fillWidth: true
            Layout.leftMargin: 19
            visible: line.open
            implicitHeight: output.implicitHeight + 12
            radius: 6
            color: Theme.codeBg
            TextEdit {
                id: output
                anchors.fill: parent
                anchors.margins: 6
                readOnly: true
                selectByMouse: true
                wrapMode: Text.WrapAnywhere
                textFormat: TextEdit.PlainText
                text: line.open ? line.call.output : ""
                color: line.call.state === "failed" ? Theme.bad : Theme.t2
                font.family: Theme.mono
                font.pixelSize: 12
                selectionColor: Theme.accentFill
            }
        }
    }
}
