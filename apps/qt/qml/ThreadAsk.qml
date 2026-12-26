import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T
import "mdblocks.mjs" as Md

// A thread's ask, as the web app's (`AskCard` of `WorkbenchPanel.tsx` with `QuestionFields` of `btw/QuestionCard.tsx`):
// each question not yet sent, the agent's context above it, with its answer (choices with Other…, or a box to write in; a
// note; Skip), and Send. Beside its label stands what it needs of you, which you can change (`QuestionMark`), and under it
// when and with what it goes ahead by itself. An answer starts where it waits on the server, else at the recommended
// choice; what you change is kept until sent. Every question of the ask answered: Send answers sends them together; some: Send N answers now sends
// those, and the rest wait here. Once every question went to the chat, the card folds to what was said (`AnsweredCard`); what
// the chat went on with by itself while others wait stands over them the same way.
ColumnLayout {
    id: card
    required property var bench
    required property string threadId
    /** The folder its texts' file links open in. */
    property string folder: bench.folder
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
    readonly property var done: open.length === 0 ? entry.questions
        : entry.questions.filter((question) => sent.has(question.id) && T.wentAhead(answers.get(question.id)))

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

    spacing: 8
    Loader {
        Layout.fillWidth: true
        visible: active
        active: card.done.length > 0
        sourceComponent: AnsweredCard {
            said: T.answeredCard(card.done, card.answers)
            // A delivery that failed after the answers were kept: said here, as the card folded.
            problem: card.open.length === 0 ? card.problem : ""
        }
    }
    Rectangle {
        Layout.fillWidth: true
        visible: card.open.length > 0
        implicitHeight: body.implicitHeight + 22
        radius: Theme.radius(8)
        color: Theme.card
        border.color: Qt.rgba(Theme.warnBase.r, Theme.warnBase.g, Theme.warnBase.b, 0.4)
        Accessible.name: "Questions: " + card.open.map((question) => question.header ?? question.question).join(", ")

        ColumnLayout {
            id: body
            x: 13
            y: 11
            width: parent.width - 26
            spacing: 12

            // Waiting: said where you answer it.
            RowLayout {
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
                model: card.open
                delegate: ColumnLayout {
                    id: fields
                    required property var modelData
                    required property int index
                    readonly property var question: modelData
                    readonly property var draft: card.draftFor(question)
                    readonly property bool choices: question.options.length > 0
                    readonly property bool otherOn: draft.typed !== undefined
                    /** What Other… held last: turned off by a choice pressed by mistake, it comes back with its words. */
                    property string otherWords: ""
                    onDraftChanged: if (choices && draft.typed !== undefined) otherWords = draft.typed
                    Layout.fillWidth: true
                    spacing: 10
                    Rectangle { Layout.fillWidth: true; visible: fields.index > 0; implicitHeight: 1; color: Theme.l2 }
                    RowLayout {
                        Layout.fillWidth: true
                        Label {
                            visible: fields.question.header !== undefined
                            text: fields.question.header ?? ""
                            textFormat: Text.PlainText
                            color: Theme.accentInk
                            font.pixelSize: Theme.small
                            leftPadding: 6
                            rightPadding: 6
                            topPadding: 2
                            bottomPadding: 2
                            background: Rectangle { radius: Theme.radius(4); color: Theme.l2 }
                        }
                        QuestionMark {
                            type: T.typeOf(card.bench.types, { thread: card.threadId, ask: card.entry.id, question: fields.question.id }) ?? ""
                            onPicked: (type) => card.bench.setType(card.threadId, card.entry.id, fields.question.id, type,
                                                                  (words) => card.bench.askSaid(card.entry.id, words))
                        }
                        Item { Layout.fillWidth: true }
                        AppButton {
                            size: "sm"
                            variant: "ghost"
                            text: fields.draft.skipped ? "Answer" : "Skip"
                            onClicked: card.change(fields.question, { skipped: !fields.draft.skipped })
                        }
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        visible: !fields.draft.skipped && fields.question.context !== undefined
                        implicitHeight: contextText.implicitHeight + 18
                        radius: Theme.radius(8)
                        color: Theme.l1
                        border.color: Theme.over(Theme.l1, Theme.l2)
                        Words { id: contextText; x: 13; y: 9; width: parent.width - 26; markdown: fields.question.context ?? ""; color: Theme.t2; fontSize: Theme.small }
                    }
                    Words { markdown: fields.question.question; color: fields.draft.skipped ? Theme.t3 : Theme.t1; fontSize: Theme.body }
                    // Goes ahead by itself: when and with what, how that is taken back, and the way to keep it.
                    GridLayout {
                        id: ahead
                        readonly property var clock: T.clockOf(card.bench.clocks, { thread: card.threadId, ask: card.entry.id, question: fields.question.id })
                        visible: clock !== null && !fields.draft.skipped
                        Layout.fillWidth: true
                        columns: width >= Theme.px(224) + 12 + waits.implicitWidth ? 2 : 1
                        columnSpacing: 12
                        rowSpacing: 6
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 6
                            Icon { Layout.alignment: Qt.AlignTop; Layout.topMargin: 1; shape: "clock"; size: 14; color: Theme.t3 }
                            Label {
                                Layout.fillWidth: true
                                text: ahead.clock === null ? "" : Md.escapeHtml(T.clockWords(ahead.clock, card.bench.now))
                                    + " <font color=\"" + Theme.t3 + "\">To take it back: " + Md.escapeHtml(ahead.clock.undo) + "</font>"
                                textFormat: Text.StyledText
                                color: Theme.t2
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
                            }
                        }
                        AppButton {
                            id: waits
                            variant: "outline"
                            size: "sm"
                            text: "Wait for me"
                            onClicked: card.bench.waitForMe(card.threadId, card.entry.id, fields.question.id, (words) => card.bench.askSaid(card.entry.id, words))
                        }
                    }
                    Label {
                        visible: fields.draft.skipped
                        text: "Skipped: nothing goes to omp for it."
                        color: Theme.t3
                        font.pixelSize: Theme.small
                    }
                    Label {
                        visible: !fields.draft.skipped && !fields.choices
                        Layout.bottomMargin: -6
                        text: "Your answer"
                        color: Theme.t2
                        font.pixelSize: Theme.small
                        font.weight: Font.Medium
                    }
                    // The choices, then Other…: ticks for several, rings for one. A choice of the asker's that only says Other
                    // is this one, not drawn twice.
                    ColumnLayout {
                        visible: !fields.draft.skipped && fields.choices
                        Layout.fillWidth: true
                        spacing: 8
                        Repeater {
                            model: fields.choices ? fields.question.options : []
                            delegate: PickRow {
                                required property var modelData
                                required property int index
                                visible: !T.isOtherLabel(modelData.label)
                                Layout.fillWidth: true
                                several: fields.question.multi === true
                                on: fields.draft.picked.includes(modelData.label)
                                label: modelData.label
                                detail: modelData.description ?? ""
                                recommended: fields.question.recommended === index
                                onClicked: {
                                    if (several) {
                                        const picked = on ? fields.draft.picked.filter((one) => one !== modelData.label) : fields.draft.picked.concat([modelData.label])
                                        card.change(fields.question, { picked: picked })
                                    } else card.change(fields.question, { picked: [modelData.label], typed: undefined })
                                }
                            }
                        }
                        PickRow {
                            Layout.fillWidth: true
                            several: fields.question.multi === true
                            on: fields.otherOn
                            label: "Other…"
                            detail: "Write your own answer"
                            onClicked: {
                                if (several) card.change(fields.question, { typed: on ? undefined : fields.otherWords })
                                else card.change(fields.question, { picked: [], typed: fields.otherWords })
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
                    AppButton {
                        visible: !fields.draft.skipped && fields.draft.note === undefined
                        size: "sm"
                        variant: "ghost"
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
                spacing: 8
                AppButton {
                    size: "sm"
                    variant: card.all ? "default" : "outline"
                    text: card.all ? "Send answers" : "Send " + card.ready.length + " answer" + (card.ready.length === 1 ? "" : "s") + " now"
                    enabled: !card.busy && card.ready.length > 0
                    onClicked: card.send()
                }
                Label {
                    visible: card.open.length > 1
                    text: card.ready.length + " of " + card.open.length + " answered"
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    font.features: ({ "tnum": 1 })
                }
            }
            Label {
                Layout.fillWidth: true
                visible: card.problem !== ""
                text: card.problem
                color: Theme.bad
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
    }

    // The question's and its context's Markdown, their links as the thread's.
    component Words: MarkdownText {
        Layout.fillWidth: true
        knownIds: card.bench.knownIds
        folder: card.folder
        session: card.bench.session
        onOpenThread: (id) => card.bench.openThread(id)
        onSaid: (text) => card.bench.said(text)
    }
    // Several lines: Enter starts a line, Ctrl+Enter sends the answers.
    component AnswerBox: AppArea {
        signal sendKeys()
        Layout.fillWidth: true
        Layout.minimumHeight: 64
        Keys.onPressed: (event) => {
            if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && (event.modifiers & Qt.ControlModifier)) {
                event.accepted = true
                sendKeys()
            }
        }
    }
}
