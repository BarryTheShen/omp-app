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

    readonly property string method: request.method
    readonly property var params: request.params || ({})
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
    Accessible.name: method === "ui.ask" ? "Questions from omp" : (request.title || "")

    // omp's own countdown: it closes the dialog when it runs out.
    property int secondsLeft: params.timeout ? Math.ceil(params.timeout / 1000) : -1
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
                text: card.request.title || ""
                color: Theme.t1
                font.pixelSize: Theme.body
                font.weight: Font.Medium
                wrapMode: Text.Wrap
            }
            Loader {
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
                visible: card.request.details !== "" || approval.full
                implicitHeight: Math.min(224, details.implicitHeight + 20)
                radius: Theme.radius(8)
                color: Theme.codeBg
                clip: true
                Flickable {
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
                        text: approval.full ? card.request.fullDetails : card.request.details
                        color: Theme.t2
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                    }
                }
            }
            AppButton {
                visible: card.request.hasMore === true
                variant: "link"
                size: "xs"
                text: approval.full ? "Show less" : "Show everything omp sent"
                onClicked: approval.full = !approval.full
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                Repeater {
                    model: card.request.choices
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
                text: "From the message box: Ctrl Enter " + (card.request.grants > 0 ? "approves once" : "approves")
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
                model: card.params.options
                delegate: Rectangle {
                    required property var modelData
                    required property int index
                    readonly property var detail: (card.params.optionDetails || [])[index] || ({})
                    Layout.fillWidth: true
                    implicitHeight: option.implicitHeight + 12
                    radius: Theme.radius(6)
                    color: optionHover.hovered ? Theme.l1 : "transparent"
                    Accessible.role: Accessible.Button
                    Accessible.name: modelData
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
                Component.onCompleted: forceActiveFocus()
                onAccepted: if (!card.busy) card.answered({ value: text })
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
                    Component.onCompleted: forceActiveFocus()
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
            readonly property var questions: card.params.questions || []
            readonly property int count: questions.length
            property int tab: 0
            property var chosen: questions.map(() => Asks.NOTHING_CHOSEN)
            readonly property var current: tab < count ? questions[tab] : undefined
            readonly property var step: Asks.goOnStep(questions, chosen, tab)

            function update(index, change) {
                const all = chosen.slice()
                all[index] = change(all[index] || Asks.NOTHING_CHOSEN)
                chosen = all
            }
            // A click on a single answer: chosen, and on to the next question or Review; never sent.
            function clickChoice(label) {
                update(tab, (now) => ({ picked: [label], typed: undefined, note: now.note }))
                if (tab < count - 1) tab += 1
                else if (count > 1) tab = count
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
            }
            function goOn() {
                if (step.label === "Skip" && step.last) card.answered({ cancelled: true })
                else if (!step.last) tab += 1
                else if (Asks.canSubmitAsk(questions, chosen)) card.answered(Asks.askAnswer(questions, chosen))
            }
            Keys.onEscapePressed: card.answered({ cancelled: true })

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
                            TapHandler { onTapped: ask.tab = index }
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
                        model: ask.current ? ask.current.options : []
                        delegate: ChoiceRow {
                            required property var modelData
                            required property int index
                            Layout.fillWidth: true
                            multi: ask.current.multi === true
                            on: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).picked.includes(modelData.label)
                            label: modelData.label + (ask.current.recommended === index ? "  (Recommended)" : "")
                            description: modelData.description || ""
                            onPicked: multi ? ask.toggle(modelData.label) : ask.clickChoice(modelData.label)
                        }
                    }
                    ChoiceRow {
                        Layout.fillWidth: true
                        multi: ask.current !== undefined && ask.current.multi === true
                        on: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).typed !== undefined
                        label: "Other…"
                        description: "Type your own answer"
                        onPicked: on ? ask.update(ask.tab, (now) => ({ picked: now.picked, typed: undefined, note: now.note })) : ask.openOther()
                    }
                    TextField {
                        id: typed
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
                        onVisibleChanged: if (visible) forceActiveFocus()
                        onTextEdited: ask.update(ask.tab, (now) => ({ picked: now.picked, typed: text, note: now.note }))
                        onAccepted: ask.goOn()
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        visible: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).note !== undefined
                        TextField {
                            id: note
                            Layout.fillWidth: true
                            placeholderText: "A note the agent gets with your answer"
                            Accessible.name: "Note on your answer"
                            text: (ask.chosen[ask.tab] || Asks.NOTHING_CHOSEN).note || ""
                            color: Theme.t1
                            placeholderTextColor: Theme.t3
                            font.pixelSize: Theme.px(13)
                            background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: note.activeFocus ? Theme.accent : Theme.l3 }
                            onVisibleChanged: if (visible) forceActiveFocus()
                            onTextEdited: ask.update(ask.tab, (now) => ({ picked: now.picked, typed: now.typed, note: text }))
                        }
                        CardButton {
                            shape: "x"
                            variant: "ghost"
                            Accessible.name: "Remove the note"
                            onClicked: ask.update(ask.tab, (now) => ({ picked: now.picked, typed: now.typed, note: undefined }))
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
                            TapHandler { onTapped: ask.tab = index }
                            RowLayout {
                                id: reviewRow
                                anchors.fill: parent
                                anchors.leftMargin: 8
                                anchors.rightMargin: 8
                                Label { text: Asks.questionName(modelData, index); color: Theme.t2; font.pixelSize: Theme.px(13) }
                                Label {
                                    Layout.fillWidth: true
                                    text: Asks.answerSummary(ask.chosen[index] || Asks.NOTHING_CHOSEN)
                                    color: Asks.isAnswered(ask.chosen[index]) ? Theme.t1 : Theme.t3
                                    font.pixelSize: Theme.px(13)
                                    horizontalAlignment: Text.AlignRight
                                    elide: Text.ElideRight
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
                        onClicked: ask.update(ask.tab, (now) => ({ picked: now.picked, typed: now.typed, note: now.note ?? "" }))
                    }
                    CardButton {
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
            // Esc leaves the form unanswered, as in omp and the web (from any field of it).
            Keys.onEscapePressed: if (!card.busy) card.answered({ cancelled: true })
            readonly property var fields: card.params.fields || []
            // Per field: a choice's ticked options and its Other… text, or a text field's text.
            property var values: fields.map((field) => field.kind === "choice"
                ? { checked: field.options.map((option, index) => option.checked ? index : -1).filter((index) => index >= 0), other: undefined }
                : { text: field.value })
            function set(index, value) {
                const all = values.slice()
                all[index] = value
                values = all
            }
            function filled(index) {
                const field = fields[index]
                const value = values[index]
                if (field.kind === "choice") return value.checked.length > 0 || (value.other ?? "").trim() !== ""
                return value.text.trim() !== ""
            }
            readonly property bool ready: fields.every((field, index) => !field.required || filled(index))
            function answer() {
                return { fields: values.map((value, index) => fields[index].kind === "choice"
                    ? (value.other !== undefined ? { checked: value.checked, other: value.other } : { checked: value.checked })
                    : { text: value.text }) }
            }

            Repeater {
                model: card.params.sections || []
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
                    Repeater {
                        model: modelData.blocks
                        delegate: Loader {
                            required property var modelData
                            Layout.fillWidth: true
                            property var block: modelData
                            sourceComponent: modelData.kind === "field" ? (form.fields[modelData.index].kind === "choice" ? choiceField : textField)
                                           : modelData.kind === "pre" ? preBlock
                                           : modelData.kind === "image" ? imageBlock
                                           : modelData.kind === "table" ? tableBlock
                                           : textBlock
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
                CardButton { text: "Submit"; variant: "primary"; enabled: !card.busy && form.ready; onClicked: card.answered(form.answer()) }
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
            Component {
                id: preBlock
                Rectangle {
                    readonly property var block: parent ? parent.block : ({})
                    implicitHeight: pre.implicitHeight + 16
                    radius: Theme.radius(6)
                    color: Theme.codeBg
                    Label {
                        id: pre
                        anchors.fill: parent
                        anchors.margins: 8
                        text: block.text
                        color: Theme.t2
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                        wrapMode: Text.WrapAnywhere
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
                    Label { id: alt; visible: block.src === null; text: block.alt; color: Theme.t3; font.pixelSize: Theme.px(12) }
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
                            if (!field.multi && !next.on) next.picked()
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
                                    ? (now.checked.includes(index) ? now.checked.filter((at) => at !== index) : now.checked.concat([index]))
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
                }
            }
            // A one-line box or a box of several lines.
            Component {
                id: textField
                ColumnLayout {
                    readonly property var block: parent ? parent.block : ({})
                    readonly property int index: block.index
                    readonly property var field: form.fields[index]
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
                        onTextChanged: if (visible) form.set(index, { text: text })
                    }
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
        /** Takes the keyboard as the web's radio and checkbox inputs do (omp's form): Tab reaches it, Space picks it, the
         *  arrows ask to move to the next answer (`step`). omp's questions keep their own keys (their highlight). */
        property bool keyed: false
        signal picked()
        signal step(int by)
        implicitHeight: rowColumn.implicitHeight + 10
        radius: Theme.radius(6)
        color: rowHover.hovered && enabled ? Theme.l1 : "transparent"
        border.width: activeFocus ? 1 : 0
        border.color: Theme.accent
        opacity: enabled ? 1 : 0.5
        activeFocusOnTab: keyed && enabled
        Keys.enabled: keyed
        Keys.onSpacePressed: row.picked()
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
                row.picked()
            }
        }
        RowLayout {
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            anchors.leftMargin: 6
            anchors.rightMargin: 6
            spacing: 8
            // The web's checkbox (a box, its check when on) or radio (a ring, its dot when on).
            Rectangle {
                Layout.alignment: Qt.AlignTop
                Layout.topMargin: 1
                implicitWidth: Theme.px(16)
                implicitHeight: Theme.px(16)
                radius: row.multi ? Theme.px(4) : width / 2
                color: row.multi && row.on ? Theme.accentFill : "transparent"
                border.color: row.on ? Theme.accent : Theme.t3
                border.width: 1
                Icon { anchors.centerIn: parent; visible: row.multi && row.on; shape: "check"; size: 14; color: "#ffffff" }
                Rectangle {
                    anchors.centerIn: parent
                    visible: !row.multi && row.on
                    width: Theme.px(8)
                    height: width
                    radius: width / 2
                    color: Theme.accent
                }
            }
            ColumnLayout {
                id: rowColumn
                Layout.fillWidth: true
                spacing: 2
                Label { Layout.fillWidth: true; text: row.label; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                Label {
                    Layout.fillWidth: true
                    visible: row.description !== ""
                    text: row.description
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                }
            }
        }
    }

    // The card's buttons: the default, a secondary one, an outlined one (Deny), or a quiet one.
    component CardButton: Button {
        id: button
        property string variant: "secondary"
        /** An icon before the text, or alone (`Icon.qml`). */
        property string shape: ""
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
