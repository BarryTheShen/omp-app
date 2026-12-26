import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "btw.mjs" as B

// Questions, as the web's (`panels/btw/BtwPanel.tsx`): the chat's side questions asked with omp's `/btw` (its BTW
// history). The topics newest first; the one picked shows its question and answer, then its follow-ups, following the
// answer as it comes until the reader scrolls up. Stop answer (X), Copy answer (C), Follow up (F; Enter sends, Esc
// cancels). omp's history is read each time the panel shows (omp's terminal may have asked some).
Item {
    id: panel
    required property var session
    /** Whether the panel shows: the session says so to the chat (omp's words for an answer that goes on unseen). */
    property bool shown: false

    function parsed(text) {
        try {
            return text === "" ? null : JSON.parse(text)
        } catch (error) {
            return null
        }
    }
    readonly property bool open: session.chatId !== ""
    readonly property var view: parsed(session.sideQuestions)
    readonly property var records: view !== null ? view.records : null
    readonly property string problem: view !== null && view.problem ? view.problem : ""
    readonly property var current: B.currentOf(records, view !== null ? view.selected : null)
    readonly property string currentId: current === undefined ? "" : current.id
    readonly property bool anyRunning: records !== null && records.some((record) => B.isRunning(record))
    readonly property bool currentRunning: current !== undefined && B.isRunning(current)
    readonly property var turns: current === undefined ? [] : B.turnsOf(current)
    property bool composing: false
    property string notice: ""
    property bool pending: false
    property string copiedId: ""
    readonly property bool canFollowUp: current !== undefined && !pending && !anyRunning
    readonly property bool copyable: current !== undefined && B.copyText(current) !== undefined
    readonly property bool copied: copiedId !== "" && copiedId === currentId

    function showNow() {
        session.setBtwShown(shown)
        if (shown && open) session.readBtw()
    }
    onShownChanged: showNow()
    onCurrentIdChanged: {
        composing = false
        notice = ""
        thread.following = true
    }
    onComposingChanged: if (composing) Qt.callLater(() => followField.forceActiveFocus())
    Connections {
        target: panel.session
        // Another chat's side questions: read them, and its chat hears the panel shows.
        function onChatIdChanged() {
            panel.composing = false
            panel.showNow()
        }
        function onBtwAsked(fromBox, problem) {
            if (fromBox) return
            panel.pending = false
            if (problem !== "") {
                panel.notice = problem
            } else {
                panel.composing = false
                followField.text = ""
            }
        }
    }

    function stop() {
        if (current !== undefined) session.cancelBtw(current.id)
    }
    function copy() {
        if (current === undefined) return
        const text = B.copyText(current)
        if (text === undefined) return
        clipboard.text = text
        clipboard.selectAll()
        clipboard.copy()
        clipboard.text = ""
        copiedId = current.id
    }
    function sendFollowUp() {
        const question = followField.text.trim()
        if (question === "") {
            notice = "Enter a follow-up question."
            return
        }
        if (current === undefined || anyRunning || pending) {
            notice = "A BTW request is busy. Try again when it finishes."
            return
        }
        pending = true
        notice = ""
        session.askBtw(question, current.id)
    }
    function pick(at) {
        if (records === null || records.length === 0) return
        const next = records[Math.max(0, Math.min(records.length - 1, at))]
        session.selectBtw(next.id)
        list.currentIndex = records.indexOf(next)
        list.forceActiveFocus()
    }

    // The clipboard, through a text field of its own (Qt Quick has no clipboard type).
    TextEdit { id: clipboard; visible: false }

    // The history's keys, as omp's: X stops the answer, C copies it, F (or Enter in the list) follows up; not while a
    // field has the keys.
    Keys.onPressed: (event) => {
        if (event.modifiers & (Qt.AltModifier | Qt.ControlModifier | Qt.MetaModifier)) return
        if (followField.activeFocus) return
        if (event.key === Qt.Key_X && panel.currentRunning) {
            panel.stop()
            event.accepted = true
        } else if (event.key === Qt.Key_C && panel.copyable) {
            panel.copy()
            event.accepted = true
        } else if ((event.key === Qt.Key_F || ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && list.activeFocus))
                   && panel.canFollowUp && !panel.composing) {
            panel.composing = true
            event.accepted = true
        }
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        Label {
            visible: !panel.open || panel.records === null
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            text: !panel.open ? "Open a chat to see its questions."
                : panel.problem !== "" ? panel.problem : "Reading the side questions…"
                WaitProbe { name: "side questions: list"; screen: "questions"; waiting: panel.open && panel.problem === "" && panel.records === null }
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        ColumnLayout {
            visible: panel.open && panel.records !== null && panel.records.length === 0
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 24
            spacing: 8
            Label { text: "No side questions yet"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium }
            Label {
                Layout.fillWidth: true
                textFormat: Text.RichText
                text: "Ask one with <span style=\"font-family:'" + Theme.mono + "'\">/btw &lt;question&gt;</span>. The answer stays out of the main conversation."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
        }

        // Nothing asked yet, or not read: the words stand at the top.
        Item { visible: !list.visible; Layout.fillHeight: true }

        // The topics, newest first.
        ListView {
            id: list
            SmoothScroll {}
            visible: panel.open && panel.records !== null && panel.records.length > 0
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(contentHeight + 12, panel.height * 0.38)
            clip: true
            topMargin: 6
            bottomMargin: 6
            leftMargin: 6
            rightMargin: 6
            spacing: 2
            model: panel.records === null ? [] : panel.records
            currentIndex: panel.records === null || panel.current === undefined ? -1 : panel.records.indexOf(panel.current)
            Accessible.role: Accessible.List
            Accessible.name: "Side questions"
            ScrollBar.vertical: AppScrollBar {}
            Keys.onPressed: (event) => {
                const at = currentIndex
                const to = event.key === Qt.Key_Down ? at + 1 : event.key === Qt.Key_Up ? at - 1
                    : event.key === Qt.Key_Home ? 0 : event.key === Qt.Key_End ? count - 1 : null
                if (to === null) return
                event.accepted = true
                panel.pick(to)
            }
            delegate: Rectangle {
                id: row
                required property var modelData
                required property int index
                readonly property bool picked: modelData.id === panel.currentId
                readonly property var status: B.statusWords(B.latestTurn(modelData).status)
                width: ListView.view.width - 12
                implicitHeight: rowColumn.implicitHeight + 16
                radius: Theme.radius(6)
                color: picked ? Theme.l2 : rowHover.hovered ? Theme.l1 : "transparent"
                Accessible.role: Accessible.ListItem
                Accessible.name: modelData.question
                Accessible.selected: picked
                HoverHandler { id: rowHover }
                TapHandler {
                    onTapped: {
                        panel.session.selectBtw(row.modelData.id)
                        list.forceActiveFocus()
                    }
                }
                ColumnLayout {
                    id: rowColumn
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    spacing: 2
                    Label {
                        Layout.fillWidth: true
                        textFormat: Text.StyledText
                        text: B.questionLabel(row.modelData.question)
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                        wrapMode: Text.Wrap
                        maximumLineCount: 2
                        elide: Text.ElideRight
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 6
                        Label { text: B.timeWords(row.modelData.createdAt); color: row.picked ? Theme.t1 : Theme.t3; font.family: Theme.mono; font.pixelSize: Theme.px(12) }
                        Label {
                            visible: text !== ""
                            text: B.followUpWords(row.modelData)
                            color: row.picked ? Theme.t1 : Theme.t3
                            font.pixelSize: Theme.px(12)
                        }
                        Item { Layout.fillWidth: true }
                        Label {
                            visible: row.status.text !== ""
                            text: (row.status.tone === "accent" ? "● " : "") + row.status.text
                            color: Theme.toneInk(row.status.tone)
                            font.pixelSize: Theme.px(12)
                        }
                    }
                }
            }
        }
        Rectangle { visible: list.visible; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // The topic picked: its question and answer, then its follow-ups.
        Flickable {
            id: thread
            SmoothScroll {}
            /** Whether the thread follows its newest text: until the reader scrolls up. */
            property bool following: true
            visible: list.visible
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            contentWidth: width
            contentHeight: turnsColumn.implicitHeight + 40
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            onContentHeightChanged: if (following) contentY = Math.max(0, contentHeight - height)
            onMovementEnded: following = contentHeight - contentY - height < 48
            ColumnLayout {
                id: turnsColumn
                // The web's `.tr-root` round its transcripts.
                x: 24
                y: 24
                width: thread.width - 48
                spacing: 20
                KeyedRepeater {
                    items: panel.turns
                    keyOf: (item, index) => index
                    delegate: ColumnLayout {
                        id: turnBox
                        required property string json
                        readonly property var modelData: JSON.parse(json)
                        required property int index
                        readonly property bool answered: modelData.answer.trim() !== ""
                        readonly property var status: B.statusWords(modelData.status)
                        Layout.fillWidth: true
                        spacing: 6
                        Accessible.name: index === 0 ? "Question" : "Follow-up"
                        RowLayout {
                            spacing: 6
                            Label { text: B.turnLine(turnBox.modelData, turnBox.index); color: Theme.t3; font.pixelSize: Theme.px(12) }
                            Label { visible: turnBox.status.text !== ""; text: "·"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                            Label {
                                visible: turnBox.status.text !== ""
                                text: (turnBox.status.tone === "accent" ? "● " : "") + turnBox.status.text
                                color: Theme.toneInk(turnBox.status.tone)
                                font.pixelSize: Theme.px(12)
                            }
                        }
                        // Your question, on a card as your messages are in the chat.
                        Rectangle {
                            Layout.maximumWidth: turnsColumn.width
                            Layout.preferredWidth: Math.min(turnsColumn.width, questionText.implicitWidth + 30)
                            implicitHeight: questionText.implicitHeight + 18
                            radius: Theme.radius(12)
                            color: Theme.panel
                            border.color: Theme.l2
                            Accessible.name: "Your question"
                            MarkdownText {
                                id: questionText
                                ownWidth: true
                                x: 15
                                y: 9
                                width: parent.width - 30
                                markdown: turnBox.modelData.question
                                session: panel.session
                                fontSize: Theme.px(14)
                            }
                        }
                        // The answer, as omp's replies; a failed turn with no text says only why it failed.
                        MarkdownText {
                            visible: turnBox.answered
                            Layout.topMargin: 4
                            Layout.fillWidth: true
                            markdown: turnBox.answered ? turnBox.modelData.answer : ""
                            session: panel.session
                            fontSize: Theme.px(14)
                        }
                        Label {
                            visible: !turnBox.answered && turnBox.modelData.error === undefined
                            text: turnBox.modelData.status === "running" ? "Thinking…" : "No answer text."
                            color: Theme.t3
                            font.pixelSize: Theme.px(13)
                        }
                        Label {
                            visible: turnBox.modelData.error !== undefined
                            Layout.fillWidth: true
                            text: turnBox.modelData.error === undefined ? "" : turnBox.modelData.error
                            color: Theme.bad
                            font.pixelSize: Theme.px(13)
                            wrapMode: Text.Wrap
                        }
                        Label {
                            visible: turnBox.modelData.status === "interrupted"
                            text: "Not resumed in this view."
                            color: Theme.t3
                            font.pixelSize: Theme.px(13)
                        }
                    }
                }
                // Follow up: Enter sends, Shift+Enter starts a line, Esc cancels.
                ColumnLayout {
                    visible: panel.composing
                    Layout.fillWidth: true
                    spacing: 6
                    Label { text: "Follow up:"; color: Theme.accentInk; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
                    TextArea {
                        id: followField
                        Layout.fillWidth: true
                        placeholderText: "Ask about this answer…"
                        wrapMode: TextEdit.Wrap
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                        Accessible.name: "Follow up"
                        background: Rectangle { radius: Theme.radius(6); color: Theme.panel; border.color: followField.activeFocus ? Theme.accent : Theme.l3 }
                        onTextChanged: panel.notice = ""
                        Keys.onPressed: (event) => {
                            if (event.key === Qt.Key_Escape) {
                                panel.composing = false
                                event.accepted = true
                            } else if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)) {
                                panel.sendFollowUp()
                                event.accepted = true
                            }
                        }
                    }
                    Label {
                        visible: panel.notice !== ""
                        Layout.fillWidth: true
                        text: panel.notice
                        color: Theme.warn
                        font.pixelSize: Theme.px(12)
                        wrapMode: Text.Wrap
                    }
                }
            }
        }

        Rectangle { visible: panel.open && panel.records !== null && panel.problem !== ""; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        Label {
            visible: panel.open && panel.records !== null && panel.problem !== ""
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            text: panel.problem
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }

        // The topic's actions, each naming its key.
        Rectangle { visible: footer.visible; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        RowLayout {
            id: footer
            visible: panel.open && panel.current !== undefined
            Layout.fillWidth: true
            Layout.margins: 10
            spacing: 8
            PanelButton {
                visible: !panel.composing && panel.currentRunning
                text: "Stop answer"
                tip: "Stop answer (X)"
                outlined: true
                onClicked: panel.stop()
            }
            PanelButton {
                visible: !panel.composing && panel.copyable
                text: panel.copied ? "Copy again" : "Copy answer"
                tip: text + " (C)"
                outlined: true
                onClicked: panel.copy()
            }
            Label {
                visible: !panel.composing && panel.copyable && panel.copied
                text: "✓ Copied"
                color: Theme.ok
                font.pixelSize: Theme.px(12)
            }
            Item { Layout.fillWidth: true }
            PanelButton {
                visible: !panel.composing && panel.canFollowUp
                text: "Follow up"
                tip: "Follow up (F)"
                primary: true
                onClicked: panel.composing = true
            }
            PanelButton {
                visible: panel.composing
                text: "Cancel"
                tip: "Cancel (Esc)"
                outlined: true
                onClicked: panel.composing = false
            }
            PanelButton {
                visible: panel.composing
                text: panel.pending ? "Sending…" : "Send"
                tip: "Send (Enter)"
                primary: true
                enabled: !panel.pending
                onClicked: panel.sendFollowUp()
            }
        }
    }
}
