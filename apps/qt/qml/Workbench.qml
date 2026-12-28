import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "attach.mjs" as Attach
import "threads.mjs" as T
import "keys.mjs" as KeyTable
import "wbkeys.mjs" as WbKeys

// A chat's Workbench, as the web app's side panel shows it (`WorkbenchPanel.tsx`): the threads of the chat you are in,
// one per piece of work like a repository's issues, in two tabs (Open, what waits on you first; Closed) with New thread
// at the row's end; the search with its filters; what stops the chat; each thread's row; and the message box at the
// foot, whose text opens a thread of its own that the chat takes up. A thread opens in its place (`ThreadView`), New
// thread shows its form. Each chat's place (the list as it was left, a thread, the form) comes back when you return to it. What the
// boxes hold is kept on this computer until sent (the app closed with a reply half written lost it).
FocusScope {
    id: wb
    required property var session
    /** The session of the chat you are in: another one than the window's own (`session`, which follows the threads) while
     *  you are in a window beside the first. */
    required property var chat
    /** The chat's folder, which file links in threads open in. */
    property string folder: ""
    /** Why a link in a thread did not open: the window says it. */
    signal said(string text)
    /** The person wants to answer what the chat asks one at a time ("answer"), or to do what only they can ("toDo"). */
    signal questionsWanted(string asks)

    /** The chat you are in: the Workbench is its. */
    readonly property string here: chat.chatId
    Bench {
        id: shared
        session: wb.session
        chat: wb.chat
        here: wb.here
        folder: wb.folder
        onOpenThread: (id) => wb.openThread(id)
        onBack: wb.back()
        onSaid: (text) => wb.said(text)
        /** The server has a post: the thread that was open under its stand-in goes on as the server's. */
        onPosted: (id, thread, ms) => {
            if (wb.view.kind === "thread" && wb.view.id === id) {
                wb.setView({ kind: "thread", id: thread })
            } else if (id === wb.justSent && ms <= 1500 && wb.view.kind === "list" && compose.text === "") {
                // Not over the next message being typed: its last letters would land in the thread that opens.
                wb.opened(thread)
            }
            if (id === wb.justSent) wb.justSent = ""
        }
    }
    Connections {
        target: Boxes
        function onCameBack(from, text, problem) {
            if (from.startsWith("reply:") || from.startsWith("new:agent:")) return
            if (from === "compose:" + wb.here) compose.show(text)
            wb.messageProblem = problem
        }
    }
    readonly property var list: shared.list
    readonly property var all: shared.all
    readonly property var knownIds: shared.knownIds
    readonly property var own: all.filter((thread) => T.isOf(thread, here, shared.shares))
    readonly property var chatAsks: shared.chatAsks
    /** What of this chat waits on you (Workbench's button counts it), and its threads with news. */
    readonly property int waitingCount: T.workbenchWaiting(here === "" ? null : here, shared.stops, all, shared.shares, shared.counted)
    readonly property int newCount: T.newIn(here === "" ? null : here, all, shared.shares)
    /** How many questions its threads ask, by what they need; none on a server that does not say what they need. */
    readonly property var asks: T.questionsIn(here, shared.counted ? all : [], shared.shares, shared.types)

    // Where you are in each chat's Workbench, kept while the app runs.
    property var places: ({})
    property var view: ({ kind: "list" })
    property string filter: "Open"
    property string searchText: ""
    readonly property var query: T.parseQuery(searchText)
    readonly property bool searching: !T.emptyQuery(query)
    // The rows, made while the list shows: behind a thread or another panel, or shut, they stay as they were until it shows
    // again.
    readonly property var tabThreads: visible && view.kind === "list" ? own.filter((thread) => T.matchesQuery(thread, query, shared.foundIn(query.words))) : null
    readonly property var nextThreads: tabThreads === null ? null : T.nested(T.filtered(tabThreads, filter))
    property var shownThreads: []
    onNextThreadsChanged: {
        if (nextThreads === null) return
        shownThreads = nextThreads
        if (backTo >= 0) Qt.callLater(putBack)
    }
    // The app starts with open threads and recent closed ones: the Closed tab or a search reads every thread, once.
    onFilterChanged: if (filter === "Closed") session.needAllThreads()
    onSearchingChanged: if (searching) session.needAllThreads()
    onQueryChanged: shared.search(query.words)

    property string messageProblem: ""
    property bool newBusy: false
    property string newProblem: ""

    // Each chat's list as it was left: its tab, what was searched for, how far it was scrolled.
    property var lists: ({})
    property string listOf: ""
    property real listTop: 0
    /** How far the list of the chat come back to was scrolled, until its rows are in; -1 for none. */
    property real backTo: -1
    function keepList() {
        if (listOf !== "") lists[listOf] = { filter: filter, search: searchText, top: backTo >= 0 ? backTo : listTop }
        listOf = here
        const left = lists[here] ?? { filter: "Open", search: "", top: 0 }
        filter = left.filter
        searchText = left.search
        backTo = left.top
        Qt.callLater(putBack)
    }
    function putBack() {
        if (backTo < 0 || nextThreads === null) return
        threadList.forceLayout()
        threadList.atTop = backTo < 1
        threadList.contentY = threadList.originY + Math.min(backTo, Math.max(0, threadList.contentHeight - threadList.height))
        listTop = backTo
        backTo = -1
    }

    onHereChanged: {
        keepList()
        setShown(places[here] ?? { kind: "list" })
        shared.rowProblem = ""
    }
    KeptBox {
        key: wb.here === "" ? "" : "compose:" + wb.here
        onOpened: (text) => compose.show(text)
        onTaken: (before, next) => { if (compose.whole === before) compose.show(next) }
    }
    /** The New thread form as it is kept, while it shows. */
    readonly property string formKey: here === "" ? "" : "new:" + here
    readonly property var form: T.keptForm(Boxes.value(formKey))
    KeptBox { key: wb.view.kind === "new" ? wb.formKey : "" }

    // —— Places ——
    function setShown(next) {
        view = next
        shared.show(next.kind === "thread" ? next.id : "")
    }
    function setView(next) {
        if (here !== "") {
            const places2 = Object.assign({}, places)
            places2[here] = next
            places = places2
        }
        setShown(next)
    }
    function openThread(id) { setView({ kind: "thread", id: id }) }
    /** A thread at one of its entries, from outside the panel. */
    function openEntry(id, entry) { shared.openEntry(id, entry) }
    function back() { setView({ kind: "list" }); listFocus.forceActiveFocus() }
    // The keys on the list's first thread, else its search (Alt+W, as the web's).
    function focusList() {
        if (here === "" || view.kind !== "list") return
        if (shownThreads.length > 0) {
            threadList.currentIndex = 0
            threadList.forceActiveFocus()
        } else searchField.focusText()
    }
    // Up and Down (J and K): the keys to the next or previous thread, the first or last when none had them.
    function moveThrough(step) {
        const count = threadList.count
        if (count === 0) return
        const at = threadList.activeFocus ? threadList.currentIndex : -1
        threadList.currentIndex = at === -1 ? (step === 1 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, at + step))
        threadList.forceActiveFocus()
        threadList.positionViewAtIndex(threadList.currentIndex, ListView.Contain)
    }
    function opened(id) {
        setView({ kind: "thread", id: id })
        threadView.focusReply()
    }

    /** The thread just sent from the box, by the id it shows under: it opens by itself only when the server had it soon. */
    property string justSent: ""
    function openFromBox(text, images, typed) {
        const sent = Attach.splitAttached(text)
        if (here === "" || (sent.text.trim() === "" && sent.files.length === 0 && images.length === 0)) return
        messageProblem = ""
        const opens = T.threadOpened(sent.text, sent.files, images.length)
        // Not always a question: the chat that takes it sorts it, and names it (its title is the start of the message).
        const args = { title: opens.title, text: Attach.withAttached(opens.text, sent.files), kind: "new", fromMessage: true,
            to: { kind: "chat", threadId: here } }
        if (images.length > 0) args.images = images
        justSent = session.post("open", JSON.stringify(args))
        // It is in the list from here on, as "Sending…"; the box is free for the next one.
        compose.clearSent(typed)
    }
    function openFromForm() {
        if (form.title.trim() === "" || newBusy) return
        newBusy = true
        newProblem = ""
        const chat = here
        const key = formKey
        shared.call("open", { title: form.title.trim(), kind: form.kind, text: form.text.trim(), to: { kind: "chat", threadId: chat } },
             (thread) => {
                 wb.newBusy = false
                 Boxes.keepValue(key, undefined)
                 wb.opened(thread.id)
             },
             (words) => { wb.newBusy = false; wb.newProblem = words })
    }
    function changeForm(fields) {
        Boxes.keepValue(formKey, Object.assign({}, form, fields))
    }

    StackLayout {
        anchors.fill: parent
        currentIndex: wb.here === "" ? 0 : wb.view.kind === "thread" ? 2 : wb.view.kind === "new" ? 3 : 1

        // —— No chat yet ——
        Label {
            text: wb.list === null && wb.session.threadsProblem !== "" ? "This server has no Workbench yet."
                : "Open a chat to see its Workbench: its threads, one per plan, feature or bug."
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
            padding: 12
            topPadding: 8
            verticalAlignment: Text.AlignTop
        }

        // —— The list ——
        FocusScope {
            id: listFocus
            // / searches, Alt+N opens a new thread, Up and Down (J, K) move through the threads; Enter opens one.
            Keys.onPressed: (event) => {
                const action = WbKeys.listAction(WbKeys.pressOf(event.key, event.text, event.modifiers, shared.typing(),
                                                                searchField.typing))
                if (action === null) return
                event.accepted = true
                if (action === "new") wb.setView({ kind: "new" })
                else if (action === "search") searchField.focusText()
                else wb.moveThrough(action === "next" ? 1 : -1)
            }
            // Alt+N as a shortcut of the window while the keys are in the list: in its search or its box, a key handler
            // would come too late, as a text field types Alt+letter.
            Shortcut {
                sequences: KeyTable.qtSequences(KeyTable.binding("workbenchNew").hotkey)
                enabled: listFocus.activeFocus
                onActivated: wb.setView({ kind: "new" })
            }
            ColumnLayout {
                anchors.fill: parent
                spacing: 0
                RowLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.rightMargin: 8
                    Layout.topMargin: 6
                    Layout.bottomMargin: 6
                    spacing: 4
                    Repeater {
                        model: T.FILTERS
                        PanelButton {
                            required property string modelData
                            text: T.tabName(modelData, wb.tabThreads ?? [], wb.searching ? 0 : T.leftOf(wb.list, wb.here))
                            tab: true
                            pressedLook: wb.filter === modelData
                            Accessible.role: Accessible.PageTab
                            onClicked: wb.filter = modelData
                        }
                    }
                    Item { Layout.fillWidth: true }
                    PanelButton {
                        shape: "plus"
                        text: wb.width < Theme.px(288) ? "" : "New thread"
                        tip: "New thread  Alt+N"
                        outlined: true
                        onClicked: wb.setView({ kind: "new" })
                    }
                }
                ThreadSearch {
                    id: searchField
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.rightMargin: 8
                    Layout.bottomMargin: 6
                    text: wb.searchText
                    threads: wb.own
                    onEdited: (text) => wb.searchText = text
                }
                ListView {
                    id: threadList
                    SmoothScroll {}
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    spacing: 4
                    boundsBehavior: Flickable.StopAtBounds
                    KeyedRows { id: threadRows; view: threadList; items: wb.shownThreads; keyOf: (item) => item.thread.id }
                    model: threadRows.model
                    // The keys move through the threads by `moveThrough` (the web's keys), and Enter opens the one they
                    // are on.
                    keyNavigationEnabled: false
                    currentIndex: -1
                    function openKeyed() {
                        if (currentIndex < 0 || currentIndex >= wb.shownThreads.length) return
                        wb.openThread(wb.shownThreads[currentIndex].thread.id)
                        threadView.forceActiveFocus()
                    }
                    Keys.onReturnPressed: openKeyed()
                    Keys.onEnterPressed: openKeyed()
                    ScrollBar.vertical: AppScrollBar {}
                    // At the top it stays there as its header comes and goes: once "Reading the threads…" had gone, its room
                    // stood empty over the first thread until the list was scrolled.
                    property bool atTop: true
                    onMovementEnded: atTop = atYBeginning
                    onContentYChanged: if (wb.backTo < 0 && wb.listOf === wb.here && visible) wb.listTop = contentY - originY
                    header: Item {
                        id: overList
                        width: threadList.width
                        // Nothing in it, no room: a column whose every part is hidden keeps the height it had.
                        height: stops.active || offer.visible || rowSaid.visible || noThreads.visible ? overColumn.implicitHeight + 4 : 0
                        onHeightChanged: if (threadList.atTop) Qt.callLater(threadList.positionViewAtBeginning)
                        ColumnLayout {
                        id: overColumn
                        width: parent.width
                        spacing: 4
                        Loader {
                            id: stops
                            Layout.fillWidth: true
                            Layout.leftMargin: 8
                            Layout.rightMargin: 8
                            Layout.bottomMargin: 6
                            active: wb.filter === "Open" && !wb.searching && shared.stops > 0
                            visible: active
                            sourceComponent: shared.stopsComponent
                        }
                        AnswerChat {
                            id: offer
                            Layout.fillWidth: true
                            Layout.leftMargin: 8
                            Layout.rightMargin: 8
                            Layout.bottomMargin: 6
                            counts: wb.asks
                            offered: wb.filter === "Open" && !wb.searching
                            onWanted: (asks) => wb.questionsWanted(asks)
                        }
                        Label {
                            id: rowSaid
                            Layout.fillWidth: true
                            Layout.leftMargin: 12
                            visible: shared.rowProblem !== ""
                            text: shared.rowProblem
                            color: Theme.bad
                            font.pixelSize: Theme.px(12)
                            wrapMode: Text.Wrap
                        }
                        Label {
                            id: noThreads
                            Layout.fillWidth: true
                            Layout.leftMargin: 12
                            Layout.topMargin: 8
                            Layout.bottomMargin: 8
                            visible: wb.shownThreads.length === 0 && !(wb.filter === "Open" && !wb.searching && shared.stops > 0)
                            WaitProbe { name: "workbench: list"; screen: "workbench"; waiting: wb.list === null }
                            text: wb.list === null ? "Reading the threads…"
                                : wb.searching ? "No " + (wb.filter === "Open" ? "open" : "closed") + " thread matches."
                                : wb.filter === "Open" ? "No open threads." : "No closed threads."
                            color: Theme.t3
                            font.pixelSize: Theme.px(13)
                        }
                        }
                    }
                    // The list puts its items at its own left edge: the row stands in from it inside one.
                    delegate: Item {
                        id: place
                        required property string json
                        readonly property var modelData: JSON.parse(json)
                        width: threadList.width
                        implicitHeight: threadRow.implicitHeight
                        ThreadRow {
                            id: threadRow
                            x: place.modelData.under ? 24 : 8
                            width: threadList.width - x - 8
                            bench: shared
                            keyed: place.ListView.isCurrentItem && threadList.activeFocus
                            thread: place.modelData.thread
                            under: place.modelData.under
                            subs: shared.subs[thread.id] ?? null
                            partOf: T.titleOf(wb.all, thread.parent) ?? ""
                            sharedWith: T.sharedWith(thread, shared.shares, wb.here).map(shared.nameOf)
                            onOpened: wb.openThread(thread.id)
                        }
                    }
                }
                // The message box: what you type opens a thread of its own, and the chat answers there.
                ThreadBox {
                    id: compose
                    Layout.fillWidth: true
                    Layout.margins: 8
                    session: wb.session
                    keptKey: wb.here === "" ? "" : "compose:" + wb.here
                    to: wb.here
                    menuOf: wb.chat
                    label: "Message the Workbench"
                    placeholder: "Tell this chat what you want…"
                    hint: "Opens a thread"
                    sendLabel: "Open a thread for it"
                    notSent: wb.messageProblem
                    onWholeChanged: if (wb.here !== "") Boxes.keep("compose:" + wb.here, whole)
                    onGoing: (text, images, typed) => wb.openFromBox(text, images, typed)
                }
            }
        }

        // —— A thread ——
        ThreadView {
            id: threadView
            bench: shared
            threadId: wb.view.kind === "thread" ? wb.view.id : ""
        }

        // —— New thread ——
        FocusScope {
            id: newForm
            readonly property var form: wb.form
            Keys.onEscapePressed: wb.back()
            Keys.onPressed: (event) => {
                if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && (event.modifiers & Qt.ControlModifier)) {
                    event.accepted = true
                    wb.openFromForm()
                }
            }
            onVisibleChanged: if (visible) newTitle.forceActiveFocus()
            ColumnLayout {
                anchors.fill: parent
                anchors.margins: 12
                anchors.topMargin: 8
                spacing: 12
                PanelButton { Layout.leftMargin: -4; shape: "arrow-left"; text: "Threads"; onClicked: wb.back() }
                Label { text: "New thread"; color: Theme.t1; font.pixelSize: Theme.title; font.weight: Font.DemiBold }
                AppField {
                    id: newTitle
                    Layout.fillWidth: true
                    text: newForm.form.title
                    placeholderText: "Title"
                    Accessible.name: "Title"
                    onTextEdited: wb.changeForm({ title: text })
                    Keys.onReturnPressed: wb.openFromForm()
                    Keys.onEnterPressed: wb.openFromForm()
                }
                // The kinds as chips with their marks: a click picks one.
                Flow {
                    Layout.fillWidth: true
                    spacing: 6
                    Repeater {
                        model: T.KINDS
                        ToolButton {
                            id: kindChip
                            required property var modelData
                            readonly property bool on: newForm.form.kind === modelData.kind
                            implicitHeight: 26
                            leftPadding: 11
                            rightPadding: 11
                            Accessible.role: Accessible.RadioButton
                            Accessible.name: modelData.label
                            Accessible.checked: on
                            onClicked: wb.changeForm({ kind: modelData.kind })
                            contentItem: Row {
                                spacing: 6
                                Icon {
                                    anchors.verticalCenter: parent.verticalCenter
                                    shape: shared.kindIcon(kindChip.modelData.kind)
                                    size: 14
                                    color: kindChip.on ? Theme.t1 : Theme.t2
                                }
                                Label {
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: kindChip.modelData.label
                                    color: kindChip.on ? Theme.t1 : Theme.t2
                                    font.pixelSize: Theme.px(12)
                                }
                            }
                            background: Rectangle {
                                radius: height / 2
                                color: kindChip.on ? Theme.faded(Theme.accentFill, 0.15) : kindChip.hovered ? Theme.l1 : "transparent"
                                border.color: kindChip.on ? Theme.accentInk : Theme.l2
                            }
                        }
                    }
                }
                ScrollView {
                    Layout.fillWidth: true
                    Layout.preferredHeight: Math.max(55, Math.min(260, newText.implicitHeight))
                    AppArea {
                        id: newText
                        text: newForm.form.text
                        placeholderText: "Details (optional)"
                        Accessible.name: "Details (optional)"
                        onTextChanged: if (text !== newForm.form.text) wb.changeForm({ text: text })
                    }
                }
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    AppButton {
                        size: "sm"
                        text: wb.newBusy ? "Opening…" : "Open the thread"
                        enabled: !wb.newBusy && newForm.form.title.trim() !== ""
                        onClicked: wb.openFromForm()
                    }
                    AppButton { size: "sm"; variant: "ghost"; text: "Cancel"; onClicked: wb.back() }
                    Label { text: "Enter in the title, or Ctrl+Enter, opens it"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                }
                Label {
                    Layout.fillWidth: true
                    visible: wb.newProblem !== ""
                    text: wb.newProblem
                    color: Theme.bad
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                }
                Item { Layout.fillHeight: true }
            }
        }
    }
}
