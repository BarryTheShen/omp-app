import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "threads.mjs" as T
import "mdblocks.mjs" as Md

// A thread's ask, as the web app's (`AskCard` of `WorkbenchPanel.tsx` with `QuestionFields` of `btw/QuestionCard.tsx`):
// each question not yet sent with its answer (choices with Other…, or a box to write in; a note; Skip), and Send. An
// answer starts where it waits on the server, else at the recommended choice; what you change is kept until sent.
// Every question of the ask answered: Send answers sends them together; some: Send N answers now sends those, and the
// rest wait here. Once every question went to the chat, the card folds to what was said.
Rectangle {
    id: card
    required property var bench
    required property string threadId
    required property var entry
    property var ask: undefined

    readonly property var sent: ask ? ask.sent : new Set()
    readonly property var answers: ask ? ask.answers : new Map()
    readonly property string keptKey: "answers:" + threadId + ":" + entry.id
    readonly property var kept: T.keptAnswers(Boxes.value(keptKey))
    KeptBox { key: card.open.length > 0 ? card.keptKey : "" }
    readonly property var open: entry.questions.filter((question) => !sent.has(question.id))
    readonly property var ready: open.filter((question) => T.decided(draftFor(question)))
    readonly property bool all: ready.length === open.length
    readonly property bool busy: bench.askBusy === entry.id
    readonly property string problem: bench.askProblems[entry.id] ?? ""
    readonly property var folded: open.length === 0 ? T.answeredCard(entry.questions, answers) : null

    function draftFor(question) {
        return kept[question.id] ?? T.draftOf(question, answers.get(question.id) ?? null)
    }
    function change(question, fields) {
        const next = Object.assign({}, kept)
        next[question.id] = Object.assign({}, draftFor(question), fields)
        Boxes.keepValue(keptKey, next)
    }
    function send() {
        if (ready.length === 0 || busy) return
        const calls = ready.map((question) => ({
            method: "answer",
            args: { id: threadId, ask: entry.id, questionId: question.id, answer: T.answerOf(draftFor(question)) },
        }))
        // Every question answered: the server sends them together. Some left: the ready ones go now.
        if (!all) calls.push({ method: "sendAnswers", args: { id: threadId, ask: entry.id } })
        bench.sendAnswers(entry.id, keptKey, calls)
    }

    implicitHeight: body.implicitHeight + 20
    radius: Theme.radius(8)
    color: folded ? Theme.l1 : Theme.card
    border.color: folded ? Theme.over(Theme.l1, Theme.l2) : Qt.rgba(Theme.warn.r, Theme.warn.g, Theme.warn.b, 0.4)
    Accessible.name: folded ? "Answered questions" : "Questions: " + open.map((question) => question.header ?? question.question).join(", ")

    ColumnLayout {
        id: body
        x: 12
        y: 10
        width: parent.width - 24
        spacing: 10

        // Done: each question with what went to the chat, on a quiet card.
        RowLayout {
            visible: card.folded !== null
            spacing: 6
            Icon { shape: "circle-check"; size: 14; color: Theme.ok }
            Label {
                text: card.folded ? card.folded.heading : ""
                color: Theme.t2
                font.pixelSize: Theme.px(12)
                font.weight: Font.Medium
            }
        }
        Repeater {
            model: card.folded ? card.folded.lines : []
            ColumnLayout {
                required property var modelData
                Layout.fillWidth: true
                spacing: 2
                Label { Layout.fillWidth: true; text: modelData.question; color: Theme.t3; font.pixelSize: Theme.px(12); wrapMode: Text.Wrap }
                Label { Layout.fillWidth: true; text: modelData.said; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                Label {
                    Layout.fillWidth: true
                    visible: modelData.note !== null
                    textFormat: Text.StyledText
                    text: "<font color=\"" + Theme.t3 + "\">Note: </font>" + Md.escapeHtml(modelData.note ?? "").replace(/\n/g, "<br/>")
                    color: Theme.t2
                    font.pixelSize: Theme.px(13)
                    wrapMode: Text.Wrap
                }
            }
        }

        // Waiting: said where you answer it.
        RowLayout {
            visible: card.folded === null
            spacing: 6
            Icon { shape: "message-circle-question-mark"; size: 14; color: Theme.warn }
            Label {
                text: "Waiting on you · " + card.open.length + " question" + (card.open.length === 1 ? "" : "s")
                color: Theme.warn
                font.pixelSize: Theme.px(12)
                font.weight: Font.Medium
            }
        }
        Repeater {
            model: card.folded === null ? card.open : []
            delegate: ColumnLayout {
                id: fields
                required property var modelData
                required property int index
                readonly property var question: modelData
                readonly property var draft: card.draftFor(question)
                readonly property bool choices: question.options.length > 0
                readonly property bool otherOn: draft.typed !== undefined
                Layout.fillWidth: true
                spacing: 8
                Rectangle { Layout.fillWidth: true; visible: fields.index > 0; implicitHeight: 1; color: Theme.l2 }
                RowLayout {
                    Layout.fillWidth: true
                    Label {
                        visible: fields.question.header !== undefined
                        text: fields.question.header ?? ""
                        color: Theme.accentInk
                        font.pixelSize: Theme.px(12)
                        leftPadding: 6
                        rightPadding: 6
                        topPadding: 2
                        bottomPadding: 2
                        background: Rectangle { radius: 3; color: Theme.l2 }
                    }
                    Item { Layout.fillWidth: true }
                    SmallButton {
                        text: fields.draft.skipped ? "Answer" : "Skip"
                        onClicked: card.change(fields.question, { skipped: !fields.draft.skipped })
                    }
                }
                TextEdit {
                    Layout.fillWidth: true
                    readOnly: true
                    selectByMouse: true
                    wrapMode: Text.Wrap
                    textFormat: TextEdit.MarkdownText
                    text: fields.question.question
                    color: fields.draft.skipped ? Theme.t3 : Theme.t1
                    font.pixelSize: Theme.px(13)
                    selectionColor: Theme.accentFill
                }
                Label {
                    visible: fields.draft.skipped
                    text: "Skipped: nothing goes to omp for it."
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                }
                Rectangle {
                    Layout.fillWidth: true
                    visible: !fields.draft.skipped && fields.question.context !== undefined
                    implicitHeight: contextText.implicitHeight + 14
                    radius: Theme.radius(8)
                    color: Theme.l1
                    border.color: Theme.l2
                    TextEdit {
                        id: contextText
                        x: 10
                        y: 7
                        width: parent.width - 20
                        readOnly: true
                        selectByMouse: true
                        wrapMode: Text.Wrap
                        textFormat: TextEdit.MarkdownText
                        text: fields.question.context ?? ""
                        color: Theme.t2
                        font.pixelSize: Theme.px(12)
                    }
                }
                Label {
                    visible: !fields.draft.skipped && !fields.choices
                    text: "Your answer"
                    color: Theme.t2
                    font.pixelSize: Theme.px(12)
                    font.weight: Font.Medium
                }
                // The choices, then Other…: ticks for several, rounds for one.
                Repeater {
                    model: !fields.draft.skipped && fields.choices ? fields.question.options : []
                    delegate: AbstractButton {
                        id: choice
                        required property var modelData
                        required property int index
                        readonly property bool other: T.isOtherLabel(modelData.label)
                        readonly property bool on: fields.draft.picked.includes(modelData.label)
                        visible: !other
                        Layout.fillWidth: true
                        Layout.preferredHeight: other ? 0 : implicitHeight
                        implicitHeight: choiceRow.implicitHeight + 4
                        Accessible.role: fields.question.multi ? Accessible.CheckBox : Accessible.RadioButton
                        Accessible.name: modelData.label
                        Accessible.checked: on
                        onClicked: {
                            if (fields.question.multi) {
                                const picked = on ? fields.draft.picked.filter((label) => label !== modelData.label) : fields.draft.picked.concat([modelData.label])
                                card.change(fields.question, { picked: picked })
                            } else card.change(fields.question, { picked: [modelData.label], typed: undefined })
                        }
                        contentItem: Item {}
                        background: RowLayout {
                            id: choiceRow
                            width: choice.width
                            spacing: 8
                            Mark { Layout.alignment: Qt.AlignTop; round: !fields.question.multi; on: choice.on }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 1
                                Label {
                                    Layout.fillWidth: true
                                    text: choice.modelData.label + (fields.question.recommended === choice.index ? "   · Recommended" : "")
                                    color: Theme.t1
                                    font.pixelSize: Theme.px(13)
                                    wrapMode: Text.Wrap
                                }
                                Label {
                                    Layout.fillWidth: true
                                    visible: choice.modelData.description !== undefined
                                    text: choice.modelData.description ?? ""
                                    color: Theme.t3
                                    font.pixelSize: Theme.px(12)
                                    wrapMode: Text.Wrap
                                }
                            }
                        }
                    }
                }
                AbstractButton {
                    id: otherChoice
                    visible: !fields.draft.skipped && fields.choices
                    Layout.fillWidth: true
                    implicitHeight: otherRow.implicitHeight + 4
                    Accessible.role: fields.question.multi ? Accessible.CheckBox : Accessible.RadioButton
                    Accessible.name: "Other…"
                    Accessible.checked: fields.otherOn
                    onClicked: {
                        if (fields.question.multi) card.change(fields.question, { typed: fields.otherOn ? undefined : "" })
                        else card.change(fields.question, { picked: [], typed: "" })
                    }
                    contentItem: Item {}
                    background: RowLayout {
                        id: otherRow
                        width: otherChoice.width
                        spacing: 8
                        Mark { Layout.alignment: Qt.AlignTop; round: !fields.question.multi; on: fields.otherOn }
                        ColumnLayout {
                            spacing: 1
                            Label { text: "Other…"; color: Theme.t1; font.pixelSize: Theme.px(13) }
                            Label { text: "Write your own answer"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                        }
                    }
                }
                AnswerBox {
                    visible: !fields.draft.skipped && (!fields.choices || fields.otherOn)
                    placeholderText: fields.choices ? "Write your own answer" : "Write your answer"
                    Accessible.name: fields.choices ? "Your own answer: " + fields.question.question : "Your answer"
                    text: fields.draft.typed ?? ""
                    onTextChanged: if (visible && text !== (fields.draft.typed ?? "")) card.change(fields.question, { typed: text })
                    onSendKeys: card.send()
                }
                SmallButton {
                    visible: !fields.draft.skipped && fields.draft.note === undefined
                    text: "Add a note"
                    onClicked: card.change(fields.question, { note: "" })
                }
                AnswerBox {
                    visible: !fields.draft.skipped && fields.draft.note !== undefined
                    placeholderText: "A note omp gets with your answer"
                    Accessible.name: "Note on your answer"
                    text: fields.draft.note ?? ""
                    onTextChanged: if (visible && text !== (fields.draft.note ?? "")) card.change(fields.question, { note: text })
                    onSendKeys: card.send()
                }
            }
        }
        RowLayout {
            visible: card.folded === null
            spacing: 8
            Button {
                text: card.all ? "Send answers" : "Send " + card.ready.length + " answer" + (card.ready.length === 1 ? "" : "s") + " now"
                enabled: !card.busy && card.ready.length > 0
                onClicked: card.send()
                contentItem: Label {
                    text: parent.text
                    color: card.all ? "#ffffff" : Theme.t1
                    font.pixelSize: Theme.px(12)
                    font.weight: Font.Medium
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                    opacity: parent.enabled ? 1 : 0.5
                }
                background: Rectangle {
                    implicitHeight: 28
                    radius: Theme.radius(6)
                    color: card.all ? Theme.accentFill : "transparent"
                    border.color: card.all ? "transparent" : Theme.l3
                }
            }
            Label {
                visible: card.open.length > 1
                text: card.ready.length + " of " + card.open.length + " answered"
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
        }
        Label {
            Layout.fillWidth: true
            visible: card.problem !== ""
            text: card.problem
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
    }

    // A tick box or a round, drawn in the theme.
    component Mark: Rectangle {
        property bool round: false
        property bool on: false
        implicitWidth: 16
        implicitHeight: 16
        Layout.topMargin: 1
        radius: round ? 8 : 4
        color: on ? Theme.accentFill : "transparent"
        border.color: on ? Theme.accentFill : Theme.l4
        Icon { anchors.centerIn: parent; visible: parent.on && !parent.round; shape: "check"; size: 14; color: "#ffffff" }
        Rectangle {
            anchors.centerIn: parent
            visible: parent.on && parent.round
            width: 7
            height: 7
            radius: 3.5
            color: "#ffffff"
        }
    }
    component SmallButton: ToolButton {
        implicitHeight: 24
        font.pixelSize: Theme.px(12)
        contentItem: Label { text: parent.text; color: parent.hovered ? Theme.t1 : Theme.t2; font.pixelSize: Theme.px(12); verticalAlignment: Text.AlignVCenter }
        background: Rectangle { radius: Theme.radius(5); color: parent.hovered ? Theme.l2 : "transparent" }
    }
    // Several lines: Enter starts a line, Ctrl+Enter sends the answers.
    component AnswerBox: TextArea {
        signal sendKeys()
        Layout.fillWidth: true
        wrapMode: TextEdit.Wrap
        color: Theme.t1
        placeholderTextColor: Theme.t3
        selectionColor: Theme.accentFill
        font.pixelSize: Theme.px(13)
        background: Rectangle { implicitHeight: 52; radius: Theme.radius(6); color: Theme.panel; border.color: parent.activeFocus ? Theme.accent : Theme.l3 }
        Keys.onPressed: (event) => {
            if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && (event.modifiers & Qt.ControlModifier)) {
                event.accepted = true
                sendKeys()
            }
        }
    }
}
