import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "asks.mjs" as Asks

// What omp waits on, above the message box, as the web app's card shows it (`apps/ui/src/chat/HostRequests.tsx`,
// `QuestionsDialog.tsx`, `FormDialog.tsx`): a tool's approval with omp's choices in omp's order, a choice, yes or no, a
// text, an editor, omp's questions (a tab each, Review when there are two or more, Other…, a note, one button to go on),
// and omp's form. One at a time; the count of the others shows under it. `answered` carries the answer in the
// dialog's own shape (`packages/contracts/src/chat-host/dialogs.ts`).
Rectangle {
    id: card
    required property var request
    property int waiting: 0
    property bool busy: false
    property string error: ""
    property real maxHeight: 420
    signal answered(var answer)

    // The request the card shows, taken once for each id: the same request read again (another one came beside it) leaves
    // what is picked, typed and focused alone, and the next one starts with none of the last one's answers.
    property var held: ({ id: "", method: "", params: {}, title: "" })
    readonly property string requestId: request.id || ""
    onRequestIdChanged: take()
    Component.onCompleted: if (held.id !== requestId) take()
    function take() {
        held = request
        secondsLeft = params.timeout ? Math.ceil(params.timeout / 1000) : -1
        body.active = false
        body.active = true
    }
    readonly property string method: held.method || ""
    readonly property var params: held.params || ({})
    /** The title omp gave: on the request as the chat reads it (`asks.rs`), in its params as the server sends it (dashboard). */
    readonly property string title: held.title || params.title || ""
    function send(answer) {
        if (!busy) answered(answer)
    }
    // The keys of the questions and the form, from their rows and from the footer's buttons alike.
    Keys.onPressed: (event) => {
        if (!hidden && body.item !== null && body.item.key !== undefined) body.item.key(event)
    }
    /** Scrolls so far that all of `item` shows (a row or a field the keyboard went to). */
    function bringIntoView(item) {
        if (!item || !item.visible) return
        const top = item.mapToItem(content, 0, 0).y
        if (top < scroller.contentY) scroller.contentY = top
        else if (top + item.height > scroller.contentY + scroller.height) scroller.contentY = top + item.height - scroller.height
    }
    // omp's questions and its form fold to one line until you are ready (their Hide, Alt+H as the web's `askHide`):
    // the request that was hidden, so the next one opens unfolded.
    property string hiddenFor: ""
    readonly property bool hidden: hiddenFor !== "" && hiddenFor === request.id
    readonly property bool canHide: method === "ui.ask" || method === "ui.form"
    function toggleHidden() {
        if (canHide) hiddenFor = hidden ? "" : request.id
    }

    radius: Theme.radius(12)
    color: Theme.card
    border.color: Theme.l3
    implicitHeight: hidden ? 44 : Math.min(maxHeight, content.implicitHeight + 28 + (footerBar.used ? footerBar.height + 11 : 0))
    clip: true
    Accessible.role: Accessible.Dialog
    Accessible.name: method === "ui.ask" ? "Questions from omp" : title

    // omp's own countdown: it closes the dialog when it runs out. Set anew for each request (`take`).
    property int secondsLeft: -1
    Timer {
        running: card.secondsLeft > 0
        interval: 1000
        repeat: true
        onTriggered: card.secondsLeft -= 1
    }

    RowLayout {
        visible: card.hidden
        objectName: "questions-hidden"
        anchors.fill: parent
        anchors.leftMargin: 14
        anchors.rightMargin: 8
        Label {
            Layout.fillWidth: true
            text: "omp is waiting on your answer" + (card.waiting > 0 ? " (" + (card.waiting + 1) + " questions)" : "")
            color: Theme.t2
            font.pixelSize: Theme.px(13)
            elide: Text.ElideRight
        }
        CardButton {
            text: card.method === "ui.ask" && card.waiting > 0 ? "Skip all" : "Skip"
            variant: "ghost"
            enabled: !card.busy
            onClicked: card.answered({ cancelled: true })
            ToolTip.visible: hovered
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: "Skip without answering  Esc"
        }
        CardButton {
            text: "Show"
            variant: "secondary"
            onClicked: card.hiddenFor = ""
            ToolTip.visible: hovered
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: "Show the questions  Alt+H"
        }
    }

    // The footer of omp's questions and its form stays in view under the part that scrolls (the web's footer under its
    // `overflow-y-auto` body): their button rows move here (`parent: footerBar`).
    Item {
        id: footerBar
        readonly property bool used: children.length > 0 && !card.hidden
        visible: used
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.leftMargin: 14
        anchors.rightMargin: 14
        anchors.bottomMargin: 8
        height: childrenRect.height
    }
    Rectangle {
        id: footerLine
        visible: footerBar.used
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: footerBar.top
        anchors.bottomMargin: 8
        height: 1
        color: Theme.l2
    }

    Flickable {
        id: scroller
        SmoothScroll {}
        visible: !card.hidden
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: footerBar.used ? footerLine.top : parent.bottom
        anchors.topMargin: 14
        anchors.leftMargin: 14
        anchors.rightMargin: 14
        anchors.bottomMargin: footerBar.used ? 8 : 14
        contentHeight: content.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: AppScrollBar { policy: ScrollBar.AsNeeded; width: 6 }

        ColumnLayout {
            id: content
            width: scroller.width
            spacing: 10

            Label {
                Layout.fillWidth: true
                visible: card.method !== "ui.ask" && card.method !== "ui.form"
                text: card.title
                color: Theme.t1
                font.pixelSize: Theme.body
                font.weight: Font.Medium
                wrapMode: Text.Wrap
            }
            Loader {
                id: body
                Layout.fillWidth: true
                sourceComponent: {
                    switch (card.method) {
                    case "ui.approve": return approveBody
                    case "ui.select": return selectBody
                    case "ui.confirm": return confirmBody
                    case "ui.input": return inputBody
                    case "ui.editor": return editorBody
                    case "ui.ask": return askBody
                    case "ui.form": return formBody
                    default: return null
                    }
                }
            }
            Label {
                Layout.fillWidth: true
                visible: card.error !== ""
                text: card.error
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            Label {
                visible: card.waiting > 0 && card.method !== "ui.ask" && card.method !== "ui.form"
                text: card.waiting === 1 ? "1 more is waiting." : card.waiting + " more are waiting."
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
        }
    }

    // —— A tool's approval ——
    Component {
        id: approveBody
        ColumnLayout {
            id: approval
            spacing: 8
            property bool full: false
            Rectangle {
                Layout.fillWidth: true
                visible: card.held.details !== "" || approval.full
                implicitHeight: Math.min(224, details.implicitHeight + 20)
                radius: Theme.radius(8)
                color: Theme.codeBg
                clip: true
                Flickable {
                    SmoothScroll {}
                    anchors.fill: parent
                    anchors.margins: 10
                    contentHeight: details.implicitHeight
                    boundsBehavior: Flickable.StopAtBounds
                    TextEdit {
                        id: details
                        width: parent.width
                        readOnly: true
                        selectByMouse: true
                        wrapMode: Text.WrapAnywhere
                        text: approval.full ? card.held.fullDetails : card.held.details
                        color: Theme.t2
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                    }
                }
            }
            AppButton {
                visible: card.held.hasMore === true
                variant: "link"
                size: "xs"
                text: approval.full ? "Show less" : "Show everything omp sent"
                onClicked: approval.full = !approval.full
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Repeater {
                    model: card.held.choices
                    delegate: CardButton {
                        required property var modelData
                        text: modelData.label
                        variant: modelData.kind === "once" ? "primary" : modelData.kind === "deny" ? "outline" : "secondary"
                        enabled: !card.busy
                        onClicked: card.answered(modelData.answer)
                    }
                }
            }
            Label {
                Layout.fillWidth: true
                text: "From the message box: Ctrl Enter " + (card.held.grants > 0 ? "approves once" : "approves")
                      + ", Esc denies."
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
        }
    }

    // —— A plain choice among omp's options ——
    Component {
        id: selectBody
        ColumnLayout {
            spacing: 2
            Repeater {
                id: picks
                model: card.params.options
                delegate: Rectangle {
                    id: pick
                    required property var modelData
                    required property int index
                    readonly property var detail: (card.params.optionDetails || [])[index] || ({})
                    Layout.fillWidth: true
                    implicitHeight: option.implicitHeight + 12
                    radius: Theme.radius(6)
                    color: optionHover.hovered ? Theme.l1 : "transparent"
                    border.width: activeFocus ? 1 : 0
                    border.color: Theme.accent
                    Accessible.role: Accessible.Button
                    Accessible.name: modelData
                    // Buttons to the keyboard, as the web's: Tab and the arrows reach them, Space and Enter press them.
                    activeFocusOnTab: true
                    onActiveFocusChanged: if (activeFocus) card.bringIntoView(pick)
                    Keys.onUpPressed: if (index > 0) picks.itemAt(index - 1).forceActiveFocus()
                    Keys.onDownPressed: if (index < picks.count - 1) picks.itemAt(index + 1).forceActiveFocus()
                    Keys.onSpacePressed: card.send({ value: modelData })
                    Keys.onReturnPressed: card.send({ value: modelData })
                    Keys.onEnterPressed: card.send({ value: modelData })
                    HoverHandler { id: optionHover }
                    TapHandler { enabled: !card.busy; onTapped: card.answered({ value: modelData }) }
                    ColumnLayout {
                        id: option
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 2
                        Label { Layout.fillWidth: true; text: modelData; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                        Label {
                            Layout.fillWidth: true
                            visible: (detail.description || "") !== ""
                            text: detail.description || ""
                            color: Theme.t3
                            font.pixelSize: Theme.px(12)
                            wrapMode: Text.Wrap
                        }
                    }
                }
            }
            CardButton {
                Layout.topMargin: 6
                text: "Cancel"
                variant: "secondary"
                enabled: !card.busy
                onClicked: card.answered({ cancelled: true })
            }
        }
    }

    // —— Yes or no ——
    Component {
        id: confirmBody
        ColumnLayout {
            spacing: 8
            Label {
                Layout.fillWidth: true
                text: card.params.message || ""
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            RowLayout {
                spacing: 8
                CardButton { text: "Yes"; variant: "primary"; enabled: !card.busy; onClicked: card.answered({ confirmed: true }) }
                CardButton { text: "No"; variant: "secondary"; enabled: !card.busy; onClicked: card.answered({ confirmed: false }) }
            }
        }
    }

    // —— A line of text; a sign-in's question shows its page to open or copy ——
    Component {
        id: inputBody
        ColumnLayout {
            spacing: 8
            RowLayout {
                visible: card.params.signIn !== undefined
                spacing: 8
                Label {
                    Layout.fillWidth: true
                    text: card.params.signIn ? "Sign in to " + card.params.signIn.name + " on its page." : ""
                    color: Theme.t2
                    font.pixelSize: Theme.px(13)
                    wrapMode: Text.Wrap
                }
                CardButton {
                    text: "Open the page"
                    variant: "secondary"
                    onClicked: Qt.openUrlExternally(card.params.signIn.url)
                }
            }
            TextField {
                id: line
                Layout.fillWidth: true
                placeholderText: card.params.placeholder || ""
                Accessible.name: "Your answer"
                color: Theme.t1
                placeholderTextColor: Theme.t3
                font.pixelSize: Theme.px(13)
                background: Rectangle { implicitHeight: 32; radius: Theme.radius(6); color: Theme.panel; border.color: line.activeFocus ? Theme.accent : Theme.l3 }
                // Never takes the keyboard by itself: the words being typed in the message box would go to omp.
                onAccepted: card.send({ value: text })
            }
            RowLayout {
                spacing: 8
                CardButton { text: "Send"; variant: "primary"; enabled: !card.busy; onClicked: card.answered({ value: line.text }) }
                CardButton { text: "Cancel"; variant: "secondary"; enabled: !card.busy; onClicked: card.answered({ cancelled: true }) }
            }
        }
    }

    // —— A longer text, in an editor filled with omp's draft ——
    Component {
        id: editorBody
        ColumnLayout {
            spacing: 8
            ScrollView {
                id: choiceScroll
                readonly property Item wheel: SmoothScroll { parent: choiceScroll; anchors.fill: parent; z: 10; flickable: choiceScroll.contentItem as Flickable }
                Layout.fillWidth: true
                Layout.preferredHeight: 160
                TextArea {
                    id: editor
                    text: card.params.prefill || ""
                    Accessible.name: "Your answer"
                    wrapMode: TextEdit.Wrap
                    color: Theme.t1
                    font.pixelSize: Theme.px(13)
                    background: Rectangle { radius: Theme.radius(6); color: Theme.panel; border.color: editor.activeFocus ? Theme.accent : Theme.l3 }
                }
            }
            RowLayout {
                spacing: 8
                CardButton { text: "Send"; variant: "primary"; enabled: !card.busy; onClicked: card.answered({ value: editor.text }) }
                CardButton { text: "Cancel"; variant: "secondary"; enabled: !card.busy; onClicked: card.answered({ cancelled: true }) }
            }
        }
    }

    // —— omp's questions: a tab each, Review when there are two or more ——
    Component {
        id: askBody
        FocusScope {
            id: ask
            implicitHeight: askColumn.implicitHeight
            // This request's for good: put away, it does not turn to the next one's while it goes.
            property var questions: card.params.questions || []
            Component.onCompleted: questions = questions
            readonly property int count: questions.length
            property int tab: 0
            property var chosen: questions.map(() => Asks.NOTHING_CHOSEN)
            /** Each question's answer the keyboard or the mouse was on last: its preview shows. */
            property var highlight: questions.map((question) => question.recommended ?? 0)
            readonly property var current: tab < count ? questions[tab] : undefined
            readonly property var step: Asks.goOnStep(questions, chosen, tab)

            function update(index, change) {
                const all = chosen.slice()
                all[index] = change(all[index] || Asks.NOTHING_CHOSEN)
                chosen = all
            }
            function mark(at) {
                if (highlight[tab] === at) return
                const all = highlight.slice()
                all[tab] = at
                highlight = all
            }
            /** Shows a question (its last answer has the keyboard) or Review. */
            function goTo(next) {
                tab = next
                if (next < count) focusRow(highlight[next] ?? 0)
                else keysHome.forceActiveFocus()
            }
            function focusRow(at) {
                const row = at < options.count ? options.itemAt(at) : otherRow
                if (row) row.forceActiveFocus()
            }
            function focusedRow() {
                for (let at = 0; at < options.count; at++) if (options.itemAt(at).activeFocus) return at
                return otherRow.activeFocus ? options.count : -1
            }
            // An arrow among the answers: round marks go round and pick, tick boxes only move and stop at the ends.
            function move(from, by) {
                const rows = options.count + 1
                const multi = current.multi === true
                if (multi && (from + by < 0 || from + by >= rows)) return
                const next = (from + by + rows) % rows
                if (next === options.count && !multi) {
                    openOther()
                    return
                }
                focusRow(next)
                if (!multi) choose(next)
            }
            function choose(at) {
                const label = current.options[at].label
                update(tab, (now) => ({ picked: [label], typed: undefined, note: now.note }))
                mark(at)
            }
            // A click on a single answer: chosen, and on to the next question or Review; never sent.
            function clickChoice(at) {
                choose(at)
                if (count > 1) goTo(tab + 1)
            }
            function toggle(label) {
                update(tab, (now) => ({
                    picked: now.picked.includes(label) ? now.picked.filter((value) => value !== label) : now.picked.concat([label]),
                    typed: now.typed,
                    note: now.note,
                }))
            }
            function openOther() {
                const multi = current.multi === true
                update(tab, (now) => ({ picked: multi ? now.picked : [], typed: now.typed ?? "", note: now.note }))
                typed.forceActiveFocus()
            }
            function closeOther() {
                update(tab, (now) => ({ picked: now.picked, typed: undefined, note: now.note }))
                otherRow.forceActiveFocus()
            }
            function openNote() {
                update(tab, (now) => ({ picked: now.picked, typed: now.typed, note: now.note ?? "" }))
                note.forceActiveFocus()
            }
            /** Back from the note to the answers; an empty note goes, and `remove` takes any. */
            function leaveNote(remove) {
                if (remove || (chosen[tab].note ?? "").trim() === "")
                    update(tab, (now) => ({ picked: now.picked, typed: now.typed, note: undefined }))
                focusRow(highlight[tab] ?? 0)
            }
            /** Next, or Submit on the last question and on Review (Enter); a lone question without an answer stays. */
            function primary() {
                if (!step.last) goTo(tab + 1)
                else if (Asks.canSubmitAsk(questions, chosen)) card.send(Asks.askAnswer(questions, chosen))
            }
            function goOn() {
                if (step.label === "Skip" && step.last) card.send({ cancelled: true })
                else primary()
            }
            function changeTab(by) {
                if (count < 2 || tab + by < 0 || tab + by > count) return false
                goTo(tab + by)
                return true
            }
            // omp's keys, as the web's card has them: Enter chooses and goes on, Tab and Shift+Tab change question, N adds
            // a note, Esc skips them all. The text boxes keep their own (they take them first).
            function key(event) {
                if (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return
                if (event.key === Qt.Key_Escape) {
                    event.accepted = true
                    card.send({ cancelled: true })
                } else if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)) {
                    event.accepted = true
                    if (event.isAutoRepeat) return
                    const at = focusedRow()
                    if (at >= 0 && current !== undefined && current.multi !== true) {
                        if (at < options.count) choose(at)
                        else if (chosen[tab].typed === undefined) {
                            openOther()
                            return
                        }
                    }
                    primary()
                } else if (event.key === Qt.Key_Tab && tab === count) {
                    event.accepted = true
                    goOnButton.forceActiveFocus(Qt.TabFocusReason)
                } else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
                    event.accepted = changeTab(event.key === Qt.Key_Tab ? 1 : -1)
                } else if (event.key === Qt.Key_N && !(event.modifiers & Qt.ShiftModifier) && current !== undefined) {
                    event.accepted = true
                    openNote()
                }
            }
            // Has the keyboard while Review shows, which has no row of its own to give it to.
            Item { id: keysHome }

            ColumnLayout {
                id: askColumn
                width: parent.width
                spacing: 10

                // The tabs: each question's name, then Review.
                Flow {
                    Layout.fillWidth: true
                    visible: ask.count > 1
                    spacing: 4
                    Repeater {
                        model: ask.count > 1 ? ask.questions.map((question, index) => Asks.questionName(question, index)).concat(["Review"]) : []
                        delegate: Rectangle {
                            required property string modelData
                            required property int index
                            implicitWidth: tabRow.implicitWidth + 16
                            implicitHeight: 26
                            radius: Theme.radius(6)
                            color: index === ask.tab ? Theme.l2 : tabHover.hovered ? Theme.l1 : "transparent"
                            Accessible.role: Accessible.PageTab
                            Accessible.name: modelData
                            HoverHandler { id: tabHover }
                            TapHandler { onTapped: ask.goTo(index) }
                            Row {
                                id: tabRow
                                anchors.centerIn: parent
                                spacing: 4
                                Icon {
                                    anchors.verticalCenter: parent.verticalCenter
                                    visible: index < ask.count && Asks.isAnswered(ask.chosen[index])
                                    shape: "check"
                                    size: 12
                                    color: tabLabel.color
                                }
                                Label {
                                    id: tabLabel
                                    text: modelData
                                    color: index === ask.tab ? Theme.t1 : Theme.t2
                                    font.pixelSize: Theme.px(12)
                                }
                            }
                        }
                    }
                }

                // One question: its text, its answers, Other…, the note.
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: ask.current !== undefined
                    spacing: 4
                    Label {
                        Layout.fillWidth: true
                        text: ask.current ? ask.current.question : ""
                        color: Theme.t1
                        font.pixelSize: Theme.body
                        font.weight: Font.Medium
                        wrapMode: Text.Wrap
                    }
                    Label {
                        visible: ask.current !== undefined && ask.current.multi === true
                        text: "Pick any that apply."
                        color: Theme.t3
                        font.pixelSize: Theme.px(12)
                    }
                    Repeater {
                        id: options
                        model: ask.current ? ask.current.options : []
                        delegate: ChoiceRow {
                            id: answerRow
                            required property var modelData
                            required property int index
                            objectName: "answer " + index
                            Layout.fillWidth: true
                            keyed: true
                            tabKey: ask.changeTab
                            multi: ask.current.multi === true
                            on: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).picked.includes(modelData.label)
                            label: modelData.label
                            recommended: ask.current.recommended === index
                            description: modelData.description || ""
                            onStep: (by) => ask.move(index, by)
                            onHoveredChanged: if (hovered) ask.mark(index)
                            onActiveFocusChanged: if (activeFocus) {
                                ask.mark(index)
                                Qt.callLater(card.bringIntoView, answerRow)
                            }
                            onPicked: (byPointer) => {
                                if (multi) ask.toggle(modelData.label)
                                else if (byPointer) ask.clickChoice(index)
                                else ask.choose(index)
                            }
                        }
                    }
                    ChoiceRow {
                        id: otherRow
                        objectName: "answer other"
                        Layout.fillWidth: true
                        keyed: true
                        tabKey: ask.changeTab
                        multi: ask.current !== undefined && ask.current.multi === true
                        on: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).typed !== undefined
                        label: "Other…"
                        description: "Type your own answer"
                        onStep: (by) => ask.move(options.count, by)
                        onActiveFocusChanged: if (activeFocus) Qt.callLater(card.bringIntoView, otherRow)
                        // A tick box is taken away again; a round mark stays, and its text has the keyboard.
                        onPicked: on && multi ? ask.closeOther() : ask.openOther()
                    }
                    TextField {
                        id: typed
                        objectName: "typed answer"
                        Layout.fillWidth: true
                        Layout.leftMargin: 26
                        visible: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).typed !== undefined
                        placeholderText: "Type your own answer"
                        Accessible.name: "Your own answer"
                        text: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).typed || ""
                        color: Theme.t1
                        placeholderTextColor: Theme.t3
                        font.pixelSize: Theme.px(13)
                        background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: typed.activeFocus ? Theme.accent : Theme.l3 }
                        onTextEdited: ask.update(ask.tab, (now) => ({ picked: now.picked, typed: text, note: now.note }))
                        onActiveFocusChanged: if (activeFocus) Qt.callLater(card.bringIntoView, typed)
                        Keys.onReturnPressed: ask.primary()
                        Keys.onEnterPressed: ask.primary()
                        // Closes the box alone: the other questions' answers stay.
                        Keys.onEscapePressed: ask.closeOther()
                    }
                    // The preview of the answer the keyboard or the mouse is on.
                    Rectangle {
                        id: preview
                        objectName: "preview"
                        readonly property string words: {
                            const option = ask.current ? ask.current.options[ask.highlight[ask.tab] ?? 0] : undefined
                            return option && option.preview ? option.preview.trim() : ""
                        }
                        Layout.fillWidth: true
                        Layout.topMargin: 4
                        visible: words !== ""
                        implicitHeight: Math.min(192, previewText.implicitHeight + 16)
                        radius: Theme.radius(8)
                        color: Theme.codeBg
                        border.color: Theme.l2
                        clip: true
                        Accessible.role: Accessible.StaticText
                        Accessible.name: "Preview"
                        Flickable {
                            SmoothScroll {}
                            anchors.fill: parent
                            anchors.margins: 8
                            contentHeight: previewText.implicitHeight
                            boundsBehavior: Flickable.StopAtBounds
                            clip: true
                            ScrollBar.vertical: AppScrollBar { policy: ScrollBar.AsNeeded; width: 6 }
                            MarkdownText {
                                id: previewText
                                width: parent.width
                                markdown: preview.words
                                fontSize: Theme.px(12)
                            }
                        }
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        visible: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).note !== undefined
                        TextField {
                            id: note
                            objectName: "answer note"
                            Layout.fillWidth: true
                            placeholderText: "A note the agent gets with your answer"
                            Accessible.name: "Note on your answer"
                            text: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).note || ""
                            color: Theme.t1
                            placeholderTextColor: Theme.t3
                            font.pixelSize: Theme.px(13)
                            background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: note.activeFocus ? Theme.accent : Theme.l3 }
                            onTextEdited: ask.update(ask.tab, (now) => ({ picked: now.picked, typed: now.typed, note: text }))
                            onActiveFocusChanged: if (activeFocus) Qt.callLater(card.bringIntoView, note)
                            // Both go back to the answers; Enter there goes on.
                            Keys.onReturnPressed: ask.leaveNote(false)
                            Keys.onEnterPressed: ask.leaveNote(false)
                            Keys.onEscapePressed: ask.leaveNote(false)
                        }
                        CardButton {
                            shape: "x"
                            variant: "ghost"
                            Accessible.name: "Remove the note"
                            onClicked: ask.leaveNote(true)
                        }
                    }
                }

                // Review: what each question has, and how many are unanswered.
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: ask.current === undefined && ask.count > 1
                    spacing: 6
                    readonly property var line: Asks.reviewLine(ask.questions, ask.chosen)
                    Label {
                        Layout.fillWidth: true
                        textFormat: Text.StyledText
                        text: (parent.line.unanswered > 0 ? "<font color=\"" + Theme.warn + "\">" + parent.line.unanswered + " unanswered</font> · " : "")
                              + parent.line.words
                        color: Theme.t2
                        font.pixelSize: Theme.px(13)
                        wrapMode: Text.Wrap
                    }
                    Repeater {
                        model: ask.current === undefined ? ask.questions : []
                        delegate: Rectangle {
                            required property var modelData
                            required property int index
                            Layout.fillWidth: true
                            implicitHeight: reviewRow.implicitHeight + 10
                            radius: Theme.radius(6)
                            color: reviewHover.hovered ? Theme.l1 : "transparent"
                            HoverHandler { id: reviewHover }
                            TapHandler { onTapped: ask.goTo(index) }
                            RowLayout {
                                id: reviewRow
                                anchors.fill: parent
                                anchors.leftMargin: 8
                                anchors.rightMargin: 8
                                Label { Layout.alignment: Qt.AlignTop; text: Asks.questionName(modelData, index); color: Theme.t2; font.pixelSize: Theme.px(13) }
                                Label {
                                    objectName: "review " + index
                                    Layout.fillWidth: true
                                    textFormat: Text.PlainText
                                    text: Asks.reviewAnswer(ask.chosen[index] || Asks.NOTHING_CHOSEN)
                                    color: Asks.isAnswered(ask.chosen[index]) ? Theme.t1 : Theme.t3
                                    font.pixelSize: Theme.px(13)
                                    horizontalAlignment: Text.AlignRight
                                    wrapMode: Text.Wrap
                                }
                            }
                        }
                    }
                }

                // The footer: the countdown, Hide, how many more wait, Note, and the one button to go on.
                RowLayout {
                    parent: footerBar
                    width: footerBar.width
                    spacing: 8
                    Label {
                        visible: card.secondsLeft >= 0
                        text: Asks.clock(Math.max(0, card.secondsLeft))
                        color: card.secondsLeft <= 30 ? Theme.warn : Theme.t3
                        font.pixelSize: Theme.px(12)
                        font.family: Theme.mono
                    }
                    CardButton {
                        text: "Hide"
                        variant: "ghost"
                        onClicked: card.toggleHidden()
                        ToolTip.visible: hovered
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: "Hide until you are ready to answer  Alt+H"
                    }
                    Label {
                        visible: card.waiting > 0
                        text: card.waiting === 1 ? "1 more is waiting." : card.waiting + " more are waiting."
                        color: Theme.t3
                        font.pixelSize: Theme.px(12)
                    }
                    Item { Layout.fillWidth: true }
                    CardButton {
                        visible: ask.current !== undefined
                        text: "Note"
                        variant: "ghost"
                        onClicked: ask.openNote()
                        ToolTip.visible: hovered
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: "Add a note to your answer  N"
                    }
                    CardButton {
                        id: goOnButton
                        text: ask.step.label
                        variant: "primary"
                        enabled: !card.busy && !(ask.step.label === "Submit" && !Asks.canSubmitAsk(ask.questions, ask.chosen))
                        onClicked: ask.goOn()
                    }
                }
            }
        }
    }

    // —— omp's form: its text, pictures and fields, as omp's parser read them ——
    Component {
        id: formBody
        ColumnLayout {
            id: form
            spacing: 10
            // This request's for good: put away, it does not turn to the next one's while it goes.
            property var sections: card.params.sections || []
            property var fields: card.params.fields || []
            property var cards: card.params.cards || []
            Component.onCompleted: {
                sections = sections
                fields = fields
                cards = cards
            }
            // Per field: a choice's ticked options and its Other… text, or a text field's text.
            property var values: Asks.initialValues(fields)
            /** Each yes/no card's verdict: true its yes side, false its no side, null none yet (skipped). */
            property var verdicts: cards.map(() => null)
            /** Per field what omp would refuse, from the last Submit; a field changed since has none until the next. */
            property var errors: ({})
            /** The field the keyboard goes to: the first that Submit found wrong. */
            property int wanted: -1
            function set(index, value) {
                const all = values.slice()
                all[index] = value
                values = all
                if (errors[index] === undefined) return
                const left = Object.assign({}, errors)
                delete left[index]
                errors = left
            }
            function judge(index, side) {
                const all = verdicts.slice()
                all[index] = all[index] === side ? null : side
                verdicts = all
            }
            function submit() {
                if (card.busy) return
                errors = Asks.formErrors(fields, values)
                const wrong = Object.keys(errors).map(Number)
                wanted = -1
                if (wrong.length > 0) wanted = Math.min.apply(null, wrong)
                else card.send(Asks.formAnswer(fields, values, cards, verdicts))
            }
            // Enter sends (Shift+Enter starts a new line in a longer box) and Esc leaves the form unanswered, from any field
            // of it, as in omp and the web.
            function key(event) {
                if (event.key === Qt.Key_Escape) {
                    event.accepted = true
                    card.send({ cancelled: true })
                } else if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)) {
                    event.accepted = true
                    if (!event.isAutoRepeat) submit()
                }
            }

            // One block of a section or a card, by its kind.
            Component {
                id: anyBlock
                Loader {
                    required property var modelData
                    Layout.fillWidth: true
                    property var block: modelData
                    sourceComponent: modelData.kind === "field" ? (form.fields[modelData.index].kind === "choice" ? choiceField : textField)
                                   : modelData.kind === "pre" || modelData.kind === "mermaid" ? preBlock
                                   : modelData.kind === "image" ? imageBlock
                                   : modelData.kind === "table" ? tableBlock
                                   : textBlock
                }
            }

            Repeater {
                model: form.sections
                delegate: ColumnLayout {
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 8
                    Label {
                        Layout.fillWidth: true
                        visible: modelData.title.length > 0
                        textFormat: Text.StyledText
                        text: card.spans(modelData.title)
                        color: Theme.t1
                        font.pixelSize: Theme.body
                        font.weight: Font.Medium
                        wrapMode: Text.Wrap
                    }
                    Repeater { model: modelData.blocks; delegate: anyBlock }
                }
            }
            // omp's yes/no cards, all at once: a button for each side; the chosen side pressed again takes it back.
            Repeater {
                model: form.cards
                delegate: Rectangle {
                    id: deck
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    implicitHeight: deckColumn.implicitHeight + 20
                    radius: Theme.radius(8)
                    color: "transparent"
                    border.color: Theme.l2
                    Accessible.role: Accessible.Grouping
                    Accessible.name: modelData.question
                    ColumnLayout {
                        id: deckColumn
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: 10
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            text: deck.modelData.question
                            textFormat: Text.PlainText
                            color: Theme.t1
                            font.pixelSize: Theme.body
                            font.weight: Font.Medium
                            wrapMode: Text.Wrap
                        }
                        Repeater { model: deck.modelData.blocks; delegate: anyBlock }
                        Row {
                            spacing: 8
                            Repeater {
                                model: [false, true]
                                delegate: CardButton {
                                    required property bool modelData
                                    objectName: "card " + deck.index + (modelData ? " yes" : " no")
                                    text: modelData ? deck.modelData.yes : deck.modelData.no
                                    variant: form.verdicts[deck.index] === modelData ? "primary" : "outline"
                                    enabled: !card.busy
                                    Accessible.checkable: true
                                    Accessible.checked: form.verdicts[deck.index] === modelData
                                    onClicked: form.judge(deck.index, modelData)
                                }
                            }
                        }
                    }
                }
            }
            // The footer, as the web's: the countdown, Hide, how many more wait, then Skip and Submit.
            RowLayout {
                parent: footerBar
                width: footerBar.width
                spacing: 8
                Label {
                    visible: card.secondsLeft >= 0
                    text: Asks.clock(Math.max(0, card.secondsLeft))
                    color: card.secondsLeft <= 30 ? Theme.warn : Theme.t3
                    font.pixelSize: Theme.px(12)
                    font.family: Theme.mono
                }
                CardButton {
                    text: "Hide"
                    variant: "ghost"
                    onClicked: card.toggleHidden()
                    ToolTip.visible: hovered
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: "Hide until you are ready to answer  Alt+H"
                }
                Label {
                    visible: card.waiting > 0
                    text: card.waiting === 1 ? "1 more is waiting." : card.waiting + " more are waiting."
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                }
                Item { Layout.fillWidth: true }
                CardButton {
                    text: "Skip"
                    variant: "ghost"
                    enabled: !card.busy
                    onClicked: card.answered({ cancelled: true })
                    ToolTip.visible: hovered
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: "Leave the questions unanswered  Esc"
                }
                CardButton {
                    text: "Submit"
                    variant: "primary"
                    enabled: !card.busy
                    onClicked: form.submit()
                    ToolTip.visible: hovered
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: "Submit  Enter"
                }
            }

            // Text and lists.
            Component {
                id: textBlock
                Label {
                    // The block, from the Loader this is loaded into (the component is declared outside it).
                    readonly property var block: parent ? parent.block : ({})
                    textFormat: Text.StyledText
                    text: block.kind === "list"
                          ? block.items.map((item, index) => (block.ordered ? (index + 1) + ". " : "• ") + card.spans(item)).join("<br>")
                          : card.spans(block.spans)
                    color: block.heading ? Theme.t1 : Theme.t2
                    font.pixelSize: Theme.body
                    font.weight: block.heading ? Font.Medium : Font.Normal
                    wrapMode: Text.Wrap
                }
            }
            // Preformatted text; a Mermaid diagram as its source, as omp and the web show one here.
            Component {
                id: preBlock
                ColumnLayout {
                    readonly property var block: parent ? parent.block : ({})
                    spacing: 4
                    Label {
                        visible: block.kind === "mermaid"
                        text: "Diagram (Mermaid)"
                        color: Theme.t3
                        font.pixelSize: Theme.px(12)
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: pre.implicitHeight + 16
                        radius: Theme.radius(6)
                        color: Theme.codeBg
                        Label {
                            id: pre
                            anchors.fill: parent
                            anchors.margins: 8
                            text: (block.kind === "mermaid" ? block.source : block.text) || ""
                            textFormat: Text.PlainText
                            color: Theme.t2
                            font.family: Theme.mono
                            font.pixelSize: Theme.px(12)
                            wrapMode: Text.WrapAnywhere
                        }
                    }
                }
            }
            Component {
                id: imageBlock
                Item {
                    readonly property var block: parent ? parent.block : ({})
                    implicitHeight: block.src ? picture.implicitHeight : alt.implicitHeight
                    Image {
                        id: picture
                        visible: block.src !== null
                        source: block.src || ""
                        width: Math.min(parent.width, sourceSize.width)
                        fillMode: Image.PreserveAspectFit
                    }
                    Label { id: alt; visible: block.src === null; text: "Picture not shown" + (block.alt ? ": " + block.alt : ""); color: Theme.t3; font.pixelSize: Theme.px(12) }
                }
            }
            Component {
                id: tableBlock
                GridLayout {
                    readonly property var block: parent ? parent.block : ({})
                    columns: block.rows.reduce((most, row) => Math.max(most, row.length), 1)
                    columnSpacing: 12
                    rowSpacing: 4
                    Repeater {
                        model: block.rows.reduce((cells, row, rowIndex) => cells.concat(row.map((cell) =>
                            ({ cell: cell, header: rowIndex < block.headerRows }))), [])
                        delegate: Label {
                            required property var modelData
                            textFormat: Text.StyledText
                            text: card.spans(modelData.cell)
                            color: modelData.header ? Theme.t1 : Theme.t2
                            font.pixelSize: Theme.px(13)
                            font.weight: modelData.header ? Font.Medium : Font.Normal
                        }
                    }
                }
            }
            // A choice: round marks, tick boxes or a list, with Other… when the form allows it.
            Component {
                id: choiceField
                ColumnLayout {
                    id: choice
                    readonly property var block: parent ? parent.block : ({})
                    readonly property int index: block.index
                    readonly property var field: form.fields[index]
                    readonly property var value: form.values[index]
                    readonly property int wanted: form.wanted
                    onWantedChanged: if (wanted === index) {
                        if (field.select) list.forceActiveFocus()
                        else (options.count > 0 ? options.itemAt(0) : otherRow).forceActiveFocus()
                        card.bringIntoView(choice)
                    }
                    spacing: 2
                    // An arrow moves to the next answer that can be picked, round at the ends; for one answer it also
                    // picks it, as a radio group's arrows do on the web (tick boxes only move).
                    function move(from, by) {
                        const rows = []
                        for (let at = 0; at < options.count; at++) rows.push(options.itemAt(at))
                        if (otherRow.visible) rows.push(otherRow)
                        for (let tried = 1; tried <= rows.length; tried++) {
                            const next = rows[((from + by * tried) % rows.length + rows.length) % rows.length]
                            if (!next.enabled) continue
                            next.forceActiveFocus()
                            if (!field.multi && !next.on) next.picked(false)
                            return
                        }
                    }
                    Label {
                        Layout.fillWidth: true
                        visible: field.label.length > 0
                        textFormat: Text.StyledText
                        text: card.spans(field.label) + (field.required ? " *" : "")
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                        wrapMode: Text.Wrap
                    }
                    AppSelect {
                        id: list
                        // Its own Enter picks in its open menu and does nothing else.
                        Keys.onReturnPressed: (event) => {
                            event.accepted = !popup.visible
                            if (event.accepted) form.submit()
                        }
                        Keys.onEnterPressed: (event) => {
                            event.accepted = !popup.visible
                            if (event.accepted) form.submit()
                        }
                        Layout.fillWidth: true
                        visible: field.select
                        model: field.options.map((option) => card.plain(option.label)).concat(field.other ? ["Other…"] : [])
                        currentIndex: value.other !== undefined ? field.options.length : (value.checked.length > 0 ? value.checked[0] : -1)
                        onActivated: (at) => form.set(index, at === field.options.length ? { checked: [], other: "" } : { checked: [at], other: undefined })
                    }
                    Repeater {
                        id: options
                        model: field.select ? [] : field.options
                        delegate: ChoiceRow {
                            required property var modelData
                            required property int index
                            readonly property int fieldIndex: choice.index
                            Layout.fillWidth: true
                            keyed: true
                            multi: field.multi
                            enabled: !modelData.disabled
                            on: value.checked.includes(index)
                            label: card.plain(modelData.label)
                            onStep: (by) => choice.move(index, by)
                            onPicked: {
                                const now = form.values[fieldIndex]
                                const checked = field.multi
                                    ? (now.checked.includes(index) ? now.checked.filter((at) => at !== index) : now.checked.concat([index]).sort((a, b) => a - b))
                                    : [index]
                                form.set(fieldIndex, { checked: checked, other: field.multi ? now.other : undefined })
                            }
                        }
                    }
                    ChoiceRow {
                        id: otherRow
                        Layout.fillWidth: true
                        visible: field.other && !field.select
                        keyed: true
                        multi: field.multi
                        on: value.other !== undefined
                        label: "Other…"
                        description: "Type your own answer"
                        onStep: (by) => choice.move(options.count, by)
                        onPicked: form.set(index, on ? { checked: value.checked, other: undefined }
                                                     : { checked: field.multi ? value.checked : [], other: "" })
                    }
                    TextField {
                        id: otherText
                        Layout.fillWidth: true
                        Layout.leftMargin: field.select ? 0 : 26
                        visible: value.other !== undefined
                        placeholderText: "Type your own answer"
                        text: value.other || ""
                        color: Theme.t1
                        placeholderTextColor: Theme.t3
                        font.pixelSize: Theme.px(13)
                        background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: otherText.activeFocus ? Theme.accent : Theme.l3 }
                        onTextEdited: form.set(index, { checked: value.checked, other: text })
                    }
                    FieldProblem { text: form.errors[index] || "" }
                }
            }
            // A one-line box or a box of several lines.
            Component {
                id: textField
                ColumnLayout {
                    id: textColumn
                    readonly property var block: parent ? parent.block : ({})
                    readonly property int index: block.index
                    readonly property var field: form.fields[index]
                    readonly property int wanted: form.wanted
                    onWantedChanged: if (wanted === index) {
                        (field.multiline ? lines : oneLine).forceActiveFocus()
                        card.bringIntoView(textColumn)
                    }
                    spacing: 4
                    Label {
                        Layout.fillWidth: true
                        visible: field.label.length > 0
                        textFormat: Text.StyledText
                        text: card.spans(field.label) + (field.required ? " *" : "")
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                        wrapMode: Text.Wrap
                    }
                    TextField {
                        id: oneLine
                        objectName: "field " + index
                        Layout.fillWidth: true
                        visible: !field.multiline
                        placeholderText: field.placeholder
                        text: field.value
                        maximumLength: field.maxLength !== undefined ? field.maxLength : 32767
                        Accessible.name: field.question
                        color: Theme.t1
                        placeholderTextColor: Theme.t3
                        font.pixelSize: Theme.px(13)
                        background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: oneLine.activeFocus ? Theme.accent : Theme.l3 }
                        onTextEdited: form.set(index, { text: text })
                    }
                    TextArea {
                        id: lines
                        Layout.fillWidth: true
                        Layout.preferredHeight: Math.max(2, field.rows) * 20 + 12
                        visible: field.multiline
                        placeholderText: field.placeholder
                        text: field.value
                        Accessible.name: field.question
                        wrapMode: TextEdit.Wrap
                        color: Theme.t1
                        placeholderTextColor: Theme.t3
                        font.pixelSize: Theme.px(13)
                        background: Rectangle { radius: Theme.radius(6); color: Theme.panel; border.color: lines.activeFocus ? Theme.accent : Theme.l3 }
                        onTextChanged: if (visible && form.values[index].text !== text) form.set(index, { text: text })
                        Keys.onPressed: (event) => form.key(event)
                    }
                    FieldProblem { text: form.errors[index] || "" }
                }
            }
        }
    }

    // A form's run of text with its emphasis, as rich text (the text itself escaped).
    function spans(list) {
        const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")
        return (list || []).map((span) => {
            const text = escape(span.text)
            switch (span.style) {
            case "code": return "<tt>" + text + "</tt>"
            case "strong": return "<b>" + text + "</b>"
            case "em": return "<i>" + text + "</i>"
            case "mark": return "<font color=\"" + Theme.warn + "\">" + text + "</font>"
            default: return text
            }
        }).join("")
    }
    function plain(list) {
        return (list || []).map((span) => span.text).join("")
    }

    // An answer to pick: a round mark for one, a tick box for several.
    component ChoiceRow: Rectangle {
        id: row
        property bool multi: false
        property bool on: false
        property string label: ""
        property string description: ""
        property bool recommended: false
        /** Takes the keyboard as the web's radio and checkbox inputs do (omp's form): Tab reaches it, Space picks it, the
         *  arrows ask to move to the next answer (`step`). omp's questions keep their own keys (their highlight). */
        property bool keyed: false
        /** What Tab (1) and Shift+Tab (-1) do here instead of leaving the row; false from it lets them leave. */
        property var tabKey: null
        readonly property alias hovered: rowHover.hovered
        /** By a click, or by a key, which only picks. */
        signal picked(bool byPointer)
        signal step(int by)
        implicitHeight: rowColumn.implicitHeight + 10
        radius: Theme.radius(6)
        color: rowHover.hovered && enabled ? Theme.l1 : "transparent"
        border.width: activeFocus ? 1 : 0
        border.color: Theme.accent
        opacity: enabled ? 1 : 0.5
        activeFocusOnTab: keyed && enabled
        Keys.enabled: keyed
        Keys.onTabPressed: (event) => event.accepted = row.tabKey !== null && row.tabKey(1)
        Keys.onBacktabPressed: (event) => event.accepted = row.tabKey !== null && row.tabKey(-1)
        Keys.onSpacePressed: row.picked(false)
        Keys.onUpPressed: row.step(-1)
        Keys.onLeftPressed: row.step(-1)
        Keys.onDownPressed: row.step(1)
        Keys.onRightPressed: row.step(1)
        Accessible.role: multi ? Accessible.CheckBox : Accessible.RadioButton
        Accessible.name: label
        Accessible.checked: on
        HoverHandler { id: rowHover }
        TapHandler {
            enabled: row.enabled
            onTapped: {
                if (row.keyed) row.forceActiveFocus()
                row.picked(true)
            }
        }
        RowLayout {
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            anchors.leftMargin: 6
            anchors.rightMargin: 6
            spacing: 8
            CheckMark { visible: row.multi; Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; ticked: row.on }
            RadioMark { visible: !row.multi; Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; chosen: row.on }
            ChoiceWords { id: rowColumn; Layout.fillWidth: true; label: row.label; detail: row.description; recommended: row.recommended }
        }
    }

    // What a form's field needs, under it.
    component FieldProblem: Label {
        Layout.fillWidth: true
        visible: text !== ""
        color: Theme.bad
        font.pixelSize: Theme.px(12)
        wrapMode: Text.Wrap
    }

    // The card's buttons: the default, a secondary one, an outlined one (Deny), or a quiet one.
    component CardButton: Button {
        id: button
        property string variant: "secondary"
        /** An icon before the text, or alone (`Icon.qml`). */
        property string shape: ""
        // Enter presses the button it is on, as Space does, and not the card's own.
        Keys.onReturnPressed: button.click()
        Keys.onEnterPressed: button.click()
        implicitHeight: 28
        leftPadding: 12
        rightPadding: 12
        contentItem: Row {
            spacing: 6
            readonly property color ink: button.variant === "primary" ? "#ffffff" : Theme.t1
            opacity: button.enabled ? 1 : 0.5
            Icon { anchors.verticalCenter: parent.verticalCenter; visible: button.shape !== ""; shape: button.shape; color: parent.ink }
            Label {
                anchors.verticalCenter: parent.verticalCenter
                visible: button.text !== ""
                text: button.text
                color: parent.ink
                font.pixelSize: Theme.px(13)
            }
        }
        background: Rectangle {
            radius: Theme.radius(6)
            color: button.variant === "primary" ? Theme.accentFill
                 : button.variant === "secondary" ? (button.hovered ? Theme.l2 : Theme.chip)
                 : button.hovered ? Theme.l1 : "transparent"
            border.color: button.variant === "outline" ? Theme.l3 : "transparent"
        }
    }
}
