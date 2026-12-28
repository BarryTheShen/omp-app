import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T
import "vendor/round.mjs" as R

// One question of a round, as the web's (`RoundQuestion.tsx`): whose it is, the question, why it is asked, and its answers
// as wide cards. A click marks an answer, and Next gives what is marked. Words (Other…, a question without choices, a note)
// are written in a field under them. The keys 1 to 9 mark as a click does; Enter is Next.
FocusScope {
    id: page
    required property var round
    /** The question it was made for, as the round has it now. */
    required property var item
    /** It takes another's place, and comes in from its side. */
    property bool slides: false

    readonly property var now: round.now
    property string key: ""
    /** Another one is on the screen by now; this page goes at once, as it was. */
    readonly property bool gone: key !== "" && item?.key !== key
    property var held: null
    // Compared here: `gone` may not have followed yet.
    onItemChanged: if (key === "" || item?.key === key) held = item
    property var draft: R.EMPTY_DRAFT
    readonly property var draftNow: key !== "" && item?.key !== key ? null : now?.drafts[item.key] ?? R.EMPTY_DRAFT
    onDraftNowChanged: if (draftNow !== null) draft = draftNow
    /** What Other… held when an answer took its place: marked by mistake, the words are there again. */
    property string wrote: ""
    onDraftChanged: if (draft.typed !== undefined) wrote = draft.typed
    readonly property var asked: held?.asked ?? null
    readonly property var question: asked?.question ?? ({ question: "", options: [], multi: false })
    readonly property bool several: question.multi === true
    readonly property string refused: !gone && now?.refused?.key === key ? now.refused.reason : ""
    property string problem: ""
    readonly property bool last: (now?.left.length ?? 0) < 2
    readonly property var bench: round.bench
    readonly property string folder: bench.folderOf(asked?.chat ?? bench.mainChat) || round.folder

    Component.onCompleted: {
        held = item
        key = item.key
        draft = draftNow
        writesAtOnce = writing
        if (slides) slide.start(now.way === "back" ? -32 : 32)
    }
    /** A question that just came takes no press yet: the second of a double click was meant for the one before. */
    readonly property double shownAt: Date.now()
    function settled(act) { if (!gone && Date.now() - shownAt >= 300) act() }

    readonly property bool writing: question.options.length === 0 || draft.typed !== undefined
    readonly property bool noting: draft.note !== undefined && !writing
    /** Whether the caret is in its field as it comes. */
    property bool writesAtOnce: false
    function rest() { nowhere.forceActiveFocus() }
    function takeKeys() {
        if (writesAtOnce) field.forceActiveFocus()
        else rest()
    }

    readonly property var options: question.options.filter((one) => !R.isOtherLabel(one.label))
    readonly property string recommended: question.recommended === undefined ? "" : question.options[question.recommended]?.label ?? ""
    function pick(label) { round.run.change(R.withChoice(draft, label, several)) }
    function other() {
        // The one answer to give stays on when it is pressed again; its field is the thing to go to.
        const on = draft.typed !== undefined
        if (!on || several) round.run.change(R.withOther(draft, on ? undefined : wrote, several))
        if (!on || !several) field.forceActiveFocus()
    }
    function addNote() {
        round.run.change(Object.assign({}, draft, { note: "" }))
        field.forceActiveFocus()
    }
    function press(at) {
        if (at < options.length) pick(options[at].label)
        else if (at === options.length) other()
    }
    readonly property var answer: R.answerOf(draft)
    function goOn() { if (answer !== null) settled(() => page.round.run.answer(page.answer)) }
    function move(type) {
        problem = ""
        round.run.move(type, (round.asks === "toDo") === (type === "do")).catch((failure) => page.problem = T.notChanged(failure.message))
    }
    Keys.onPressed: (event) => {
        if (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
        if (question.options.length === 0 || field.activeFocus) return
        if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
            // On an answer not marked yet, and on any other button, it presses that (`RoundDialog.qml`).
            const focused = page.Window.activeFocusItem
            if (focused?.click !== undefined && focused.on !== true) return
            event.accepted = true
            if (!event.isAutoRepeat) goOn()
        } else if (event.key >= Qt.Key_1 && event.key <= Qt.Key_9) {
            event.accepted = true
            const at = event.key - Qt.Key_1
            // Left on another answer, the keys would have Enter press that one.
            rest()
            settled(() => page.press(at))
        }
    }
    Item { id: nowhere; focus: true }

    Accessible.role: Accessible.Grouping
    Accessible.name: "Question: " + (question.header ?? question.question)

    ColumnLayout {
        anchors.fill: parent
        spacing: 0
        Flickable {
            id: scroller
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            contentWidth: width
            contentHeight: body.implicitHeight + 20
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            /** Brings what is between `top` and `bottom` of the page into view. */
            function see(top, bottom) {
                contentY = Math.max(0, Math.min(Math.max(contentY, bottom - height), top, contentHeight - height))
            }
            ColumnLayout {
                id: body
                x: 20
                width: parent.width - 40
                spacing: 12
                transform: Translate { id: shift }
                ParallelAnimation {
                    id: slide
                    function start(from) { across.from = from; restart() }
                    NumberAnimation { id: across; target: shift; property: "x"; to: 0; duration: 200; easing.type: Easing.OutCubic }
                    NumberAnimation { target: body; property: "opacity"; from: 0; to: 1; duration: 200; easing.type: Easing.OutCubic }
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 12
                    AbstractButton {
                        id: from
                        objectName: "round-from"
                        readonly property string title: page.asked === null ? "" : T.titleOf(page.bench.all, page.asked.thread) ?? page.asked.title
                        readonly property string chatName: page.asked === null || page.asked.chat === null ? "" : page.bench.names[page.asked.chat] || page.asked.chatTitle || ""
                        Layout.fillWidth: true
                        Layout.maximumWidth: Math.ceil(implicitWidth)
                        focusPolicy: Qt.TabFocus
                        text: page.round.chat !== "" || chatName === "" ? title : chatName + " · " + title
                        Accessible.name: "Open the thread " + title
                        HoverHandler { cursorShape: Qt.PointingHandCursor }
                        onClicked: page.round.openAsking(page.asked)
                        contentItem: RowLayout {
                            spacing: 4
                            Label {
                                Layout.fillWidth: true
                                text: from.text
                                textFormat: Text.PlainText
                                color: from.hovered || from.visualFocus ? Theme.t1 : Theme.t3
                                font.pixelSize: Theme.body
                                elide: Text.ElideRight
                                maximumLineCount: 1
                            }
                            Icon { shape: "chevron-right"; size: 14; color: from.hovered || from.visualFocus ? Theme.t1 : Theme.t3 }
                        }
                        background: Rectangle {
                            anchors.fill: parent
                            anchors.margins: -2
                            radius: Theme.radius(4)
                            color: "transparent"
                            border.color: from.visualFocus ? Theme.accent : "transparent"
                        }
                    }
                    Item { Layout.fillWidth: true }
                    QuestionMark {
                        focusPolicy: Qt.TabFocus
                        type: page.held?.type ?? ""
                        onPicked: (type) => page.move(type)
                    }
                }
                Label {
                    objectName: "round-problem"
                    Layout.fillWidth: true
                    visible: text !== ""
                    text: page.problem !== "" ? page.problem : page.refused !== "" ? "Not sent: " + page.refused : ""
                    textFormat: Text.PlainText
                    color: Theme.bad
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                    Accessible.role: Accessible.AlertMessage
                    Accessible.name: text
                }
                Words { markdown: page.question.question; color: Theme.t1; fontSize: Theme.px(18); leading: 1.375; weight: Font.Medium }
                GoesAhead {
                    Layout.fillWidth: true
                    clock: page.held?.clock ?? null
                    now: page.bench.now
                    onWaitWanted: page.bench.waitForMe(page.asked.thread, page.asked.ask, page.question.id, (words) => page.problem = words)
                }
                // Why it is asked: its first lines, and the rest at a press.
                Rectangle {
                    id: reason
                    readonly property string text: (page.question.context ?? "").trim() || (page.asked?.words ?? "").trim()
                    readonly property real line: Theme.body * 1.55
                    readonly property real most: Math.round(10 * line)
                    property bool whole: false
                    readonly property bool cut: !whole && reasonWords.implicitHeight > most + line
                    /** What is seen where it stands: its own colour lets the window's through. */
                    readonly property color under: Theme.over(Theme.pop, Theme.l1)
                    Layout.fillWidth: true
                    visible: text !== ""
                    implicitHeight: (cut ? most + more.height + 4 : reasonWords.implicitHeight) + 22
                    radius: Theme.radius(8)
                    color: Theme.l1
                    border.color: Theme.over(Theme.l1, Theme.l2)
                    Accessible.role: Accessible.Grouping
                    Accessible.name: "Why it is asked"
                    // It does not scroll: the rest comes with More.
                    Flickable {
                        x: 15
                        y: 11
                        width: parent.width - 30
                        height: reason.cut ? reason.most : reasonWords.implicitHeight
                        contentHeight: reasonWords.implicitHeight
                        interactive: false
                        clip: reason.cut
                        Words { id: reasonWords; width: parent.width; markdown: reason.text; color: Theme.t2; fontSize: Theme.body }
                    }
                    Rectangle {
                        visible: reason.cut
                        x: 15
                        y: 11 + reason.most - height
                        width: parent.width - 30
                        height: reason.most * 0.3
                        gradient: Gradient {
                            GradientStop { position: 0; color: Theme.faded(reason.under, 0) }
                            GradientStop { position: 1; color: reason.under }
                        }
                    }
                    AppButton {
                        id: more
                        visible: reason.cut
                        x: 15
                        anchors.bottom: parent.bottom
                        anchors.bottomMargin: 6
                        variant: "link"
                        size: "sm"
                        text: "More"
                        focusPolicy: Qt.TabFocus
                        onClicked: reason.whole = true
                    }
                }
                ColumnLayout {
                    visible: page.question.options.length > 0
                    Layout.fillWidth: true
                    Layout.topMargin: 4
                    spacing: 8
                    Repeater {
                        model: page.options
                        delegate: RoundChoice {
                            required property var modelData
                            required property int index
                            Layout.fillWidth: true
                            label: modelData.label
                            says: (modelData.description ?? "").trim()
                            recommended: modelData.label === page.recommended
                            several: page.several
                            on: page.draft.picked.includes(modelData.label)
                            at: index + 1
                            onClicked: page.settled(() => page.pick(modelData.label))
                        }
                    }
                    RoundChoice {
                        visible: page.question.options.length > 0
                        Layout.fillWidth: true
                        label: "Other…"
                        quiet: true
                        several: page.several
                        on: page.draft.typed !== undefined
                        at: page.options.length + 1
                        onClicked: page.settled(page.other)
                    }
                }
                FootKey {
                    visible: !field.visible
                    text: "Add a note"
                    onClicked: page.settled(page.addNote)
                }
                AppArea {
                    id: field
                    readonly property string value: (page.noting ? page.draft.note : page.draft.typed) ?? ""
                    objectName: "round-field"
                    Layout.fillWidth: true
                    Layout.minimumHeight: Math.ceil(3 * Theme.body * 1.4) + topPadding + bottomPadding
                    visible: page.writing || page.noting
                    placeholderText: page.noting ? "A note with your answer…" : "Write your answer…"
                    Accessible.name: page.noting ? "Your note" : "Your answer"
                    // What was kept of it, or was written on another device.
                    onValueChanged: takeValue()
                    /** The caret comes after what is there; a field still being made does not place it yet. */
                    function takeValue() {
                        if (text === value) return
                        text = value
                        cursorPosition = length
                    }
                    Component.onCompleted: {
                        takeValue()
                        cursorPosition = length
                    }
                    onTextChanged: {
                        if (!visible || page.gone || text === value) return
                        page.round.run.change(page.noting ? Object.assign({}, page.draft, { note: text }) : R.withOther(page.draft, text, page.several))
                    }
                    onVisibleChanged: if (!visible && activeFocus) page.rest()
                    // The line that is written stays in view.
                    onCursorRectangleChanged: if (activeFocus) seen.restart()
                    onActiveFocusChanged: if (activeFocus) seen.restart()
                    Timer {
                        id: seen
                        interval: 0
                        onTriggered: scroller.see(field.y + field.cursorRectangle.y - 12, field.y + field.cursorRectangle.y + field.cursorRectangle.height + 24)
                    }
                    // Enter goes on, as it sends in a message box; with Shift it starts a line.
                    Keys.onPressed: (event) => {
                        if ((event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter) || (event.modifiers & (Qt.ShiftModifier | Qt.AltModifier))) return
                        event.accepted = true
                        if (!event.isAutoRepeat) page.goOn()
                    }
                }
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 12
            Layout.rightMargin: 12
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            spacing: 4
            FootKey {
                visible: !page.last
                text: "At the end"
                onClicked: page.settled(() => page.round.run.toTheEnd())
            }
            FootKey {
                id: later
                text: "Remind me"
                property var menu: null
                onClicked: {
                    if (menu === null) menu = times.createObject(later)
                    menu.now = Date.now()
                    menu.fit()
                    menu.popup(later, 0, -menu.implicitHeight - 4)
                }
            }
            FootKey { text: "Skip"; onClicked: page.settled(() => page.round.run.skip()) }
            Item { Layout.fillWidth: true }
            AppButton {
                leftPadding: 20
                rightPadding: 20
                focusPolicy: Qt.TabFocus
                text: page.last ? "Send" : "Next"
                enabled: page.answer !== null
                onClicked: page.goOn()
            }
        }
    }

    component FootKey: AppButton { variant: "ghost"; words: Theme.t2; focusPolicy: Qt.TabFocus }
    component Words: MarkdownText {
        Layout.fillWidth: true
        knownIds: page.bench.knownIds
        folder: page.folder
        session: page.round.session
        onOpenThread: (id) => page.round.openThread(id)
        onSaid: (text) => page.problem = text
    }
    /** A time the question can be put away until: its name, and at the right when that is. */
    component Until: AppMenuItem {
        id: until
        required property var modelData
        text: modelData.label
        contentItem: RowLayout {
            spacing: 24
            Label { Layout.fillWidth: true; text: until.text; color: Theme.t1; font.pixelSize: Theme.body }
            Label { text: until.modelData.when; color: Theme.t3; font.pixelSize: Theme.small; font.features: ({ "tnum": 1 }) }
        }
        onTriggered: page.settled(() => page.round.run.putAway(modelData.until))
    }
    Component {
        id: times
        AppMenu {
            id: remind
            property double now: Date.now()
            least: Theme.px(288)
            delegate: AppMenuItem {}
            AppMenuTitle { text: "Ask me again" }
            // A Repeater's rows would come after the line and the last one.
            Instantiator {
                model: R.reminders(remind.now)
                delegate: Until {}
                onObjectAdded: (at, row) => remind.insertItem(at + 1, row)
                onObjectRemoved: (at, row) => remind.removeItem(row)
            }
            AppMenuLine {}
            AppMenu {
                title: "Another day"
                least: Theme.px(224)
                Repeater { model: R.reminderDays(remind.now); delegate: Until {} }
            }
        }
    }
}
