import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "threads.mjs" as T
import "keys.mjs" as KeyTable
import "wbkeys.mjs" as WbKeys

// A chat's Workbench, as the web app's side panel shows it (`WorkbenchPanel.tsx`): the threads of the chat you are in,
// one per piece of work like a repository's issues, in two tabs (Open, what waits on you first; Closed) with New thread
// at the row's end; the search with its filters; what stops the chat; each thread's row; and the message box at the
// foot, whose text opens a thread of its own that the chat takes up. A thread opens in its place (`ThreadView`), New
// thread shows its form. Each chat's place (the list, a thread, the form) comes back when you return to it. What the
// boxes hold is kept on this computer until sent (the app closed with a reply half written lost it).
FocusScope {
    id: wb
    required property var session
    /** The chat's folder, which file links in threads open in. */
    property string folder: ""
    /** Why a link in a thread did not open: the window says it. */
    signal said(string text)

    /** The chat you are in: the Workbench is its. */
    readonly property string here: session.chatId
    Bench {
        id: shared
        session: wb.session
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
            if (from.startsWith("reply:")) return
            if (from === "compose:" + wb.here) compose.show(text)
            wb.messageProblem = problem
        }
    }
    readonly property var list: shared.list
    readonly property var all: shared.all
    readonly property var knownIds: shared.knownIds
    readonly property var own: all.filter((thread) => thread.owner === here)
    readonly property var chatAsks: shared.chatAsks
    /** What of this chat waits on you (Workbench's button counts it), and its threads with news. */
    readonly property int waitingCount: T.workbenchWaiting(here === "" ? null : here, chatAsks.length, all)
    readonly property int newCount: T.newIn(here === "" ? null : here, all)

    // Where you are in each chat's Workbench, kept while the app runs.
    property var places: ({})
    property var view: ({ kind: "list" })
    property string filter: "Open"
    property string searchText: ""
    readonly property var query: T.parseQuery(searchText)
    readonly property bool searching: !T.emptyQuery(query)
    readonly property var tabThreads: own.filter((thread) => T.matchesQuery(thread, query, shared.foundIn(query.words)))
    readonly property var shownThreads: T.nested(T.filtered(tabThreads, filter))
    // The app starts with open threads and recent closed ones: the Closed tab or a search reads every thread, once.
    onFilterChanged: if (filter === "Closed") session.needAllThreads()
    onSearchingChanged: if (searching) session.needAllThreads()
    onQueryChanged: shared.search(query.words)

    property string messageProblem: ""
    property bool newBusy: false
    property string newProblem: ""

    onHereChanged: {
        setShown(places[here] ?? { kind: "list" })
        compose.show(shared.keptValue("compose:" + here) ?? "")
        shared.rowProblem = ""
    }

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
        // Pictures alone: the thread is named after them.
        const message = T.threadFromMessage(text)
            ?? (images.length === 0 ? null : { title: images.length === 1 ? "An image" : images.length + " images", text: "" })
        if (message === null || here === "") return
        messageProblem = ""
        // Not always a question: the chat that takes it sorts it, and names it (its title is the start of the message).
        const args = { title: message.title, text: message.text, kind: "new", fromMessage: true, to: { kind: "chat", threadId: here } }
        if (images.length > 0) args.images = images
        justSent = session.post("open", JSON.stringify(args))
        // It is in the list from here on, as "Sending…"; the box is free for the next one.
        compose.clearSent(typed)
    }
    function openFromForm() {
        const form = shared.keptValue("new:" + here) ?? { title: "", kind: "new", text: "" }
        if (form.title.trim() === "" || newBusy) return
        newBusy = true
        newProblem = ""
        const chat = here
        shared.call("open", { title: form.title.trim(), kind: form.kind, text: form.text.trim(), to: { kind: "chat", threadId: chat } },
             (thread) => {
                 wb.newBusy = false
                 shared.keep("new:" + chat, undefined)
                 wb.opened(thread.id)
             },
             (words) => { wb.newBusy = false; wb.newProblem = words })
    }
    function changeForm(fields) {
        const form = shared.keptValue("new:" + here) ?? { title: "", kind: "new", text: "" }
        shared.keep("new:" + here, Object.assign({}, form, fields))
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
                            text: T.tabName(modelData, wb.tabThreads, wb.searching ? 0 : T.leftOf(wb.list, wb.here))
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
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    spacing: 4
                    boundsBehavior: Flickable.StopAtBounds
                    model: wb.shownThreads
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
                    header: ColumnLayout {
                        width: threadList.width
                        spacing: 4
                        Loader {
                            Layout.fillWidth: true
                            Layout.leftMargin: 8
                            Layout.rightMargin: 8
                            Layout.bottomMargin: 6
                            active: wb.filter === "Open" && !wb.searching && wb.chatAsks.length > 0
                            visible: active
                            sourceComponent: shared.stopsComponent
                        }
                        Label {
                            Layout.fillWidth: true
                            Layout.leftMargin: 12
                            visible: shared.rowProblem !== ""
                            text: shared.rowProblem
                            color: Theme.bad
                            font.pixelSize: Theme.px(11)
                            wrapMode: Text.Wrap
                        }
                        Label {
                            Layout.fillWidth: true
                            Layout.leftMargin: 12
                            visible: wb.shownThreads.length === 0 && !(wb.filter === "Open" && !wb.searching && wb.chatAsks.length > 0)
                            WaitProbe { name: "workbench: list"; screen: "workbench"; waiting: wb.list === null }
                            text: wb.list === null ? "Reading the threads…"
                                : wb.searching ? "No " + (wb.filter === "Open" ? "open" : "closed") + " thread matches."
                                : wb.filter === "Open" ? "No open threads." : "No closed threads."
                            color: Theme.t3
                            font.pixelSize: Theme.px(13)
                        }
                    }
                    delegate: ThreadRow {
                        required property var modelData
                        x: modelData.under ? 24 : 8
                        width: threadList.width - (modelData.under ? 32 : 16)
                        bench: shared
                        keyed: ListView.isCurrentItem && threadList.activeFocus
                        thread: modelData.thread
                        under: modelData.under
                        subs: T.subsOf(wb.all, modelData.thread.id)
                        partOf: T.titleOf(wb.all, modelData.thread.parent) ?? ""
                        onOpened: wb.openThread(modelData.thread.id)
                    }
                }
                // The message box: what you type opens a thread of its own, and the chat answers there.
                ThreadBox {
                    id: compose
                    Layout.fillWidth: true
                    Layout.margins: 8
                    session: wb.session
                    label: "Message the Workbench"
                    placeholder: "Tell this chat what you want…"
                    hint: "Opens a thread"
                    sendLabel: "Open a thread for it"
                    problem: wb.messageProblem
                    onWholeChanged: if (wb.here !== "") shared.keep("compose:" + wb.here, whole)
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
            readonly property var form: shared.keptValue("new:" + wb.here) ?? { title: "", kind: "new", text: "" }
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
                spacing: 12
                PanelButton { shape: "arrow-left"; text: "Threads"; onClicked: wb.back() }
                Label { text: "New thread"; color: Theme.t1; font.pixelSize: Theme.title; font.weight: Font.DemiBold }
                TextField {
                    id: newTitle
                    Layout.fillWidth: true
                    text: newForm.form.title
                    placeholderText: "Title"
                    Accessible.name: "Title"
                    color: Theme.t1
                    placeholderTextColor: Theme.t3
                    selectionColor: Theme.accentFill
                    font.pixelSize: Theme.px(13)
                    background: Rectangle { implicitHeight: 32; radius: Theme.radius(6); color: Theme.panel; border.color: newTitle.activeFocus ? Theme.accent : Theme.l3 }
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
                            leftPadding: 10
                            rightPadding: 10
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
                                color: kindChip.on ? Qt.rgba(Theme.accent.r, Theme.accent.g, Theme.accent.b, 0.15) : kindChip.hovered ? Theme.l1 : "transparent"
                                border.color: kindChip.on ? Theme.accentInk : Theme.l2
                            }
                        }
                    }
                }
                ScrollView {
                    Layout.fillWidth: true
                    Layout.preferredHeight: Math.max(72, Math.min(260, newText.implicitHeight))
                    TextArea {
                        id: newText
                        text: newForm.form.text
                        placeholderText: "Details (optional)"
                        Accessible.name: "Details (optional)"
                        wrapMode: TextEdit.Wrap
                        color: Theme.t1
                        placeholderTextColor: Theme.t3
                        selectionColor: Theme.accentFill
                        font.pixelSize: Theme.px(13)
                        background: Rectangle { radius: Theme.radius(6); color: Theme.panel; border.color: newText.activeFocus ? Theme.accent : Theme.l3 }
                        onTextChanged: if (text !== newForm.form.text) wb.changeForm({ text: text })
                    }
                }
                Flow {
                    Layout.fillWidth: true
                    spacing: 8
                    Button {
                        text: wb.newBusy ? "Opening…" : "Open the thread"
                        enabled: !wb.newBusy && newForm.form.title.trim() !== ""
                        onClicked: wb.openFromForm()
                        contentItem: Label {
                            text: parent.text
                            color: "#ffffff"
                            font.pixelSize: Theme.px(12)
                            font.weight: Font.Medium
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                            opacity: parent.enabled ? 1 : 0.5
                        }
                        background: Rectangle { implicitHeight: 28; radius: Theme.radius(6); color: Theme.accentFill }
                    }
                    PanelButton { text: "Cancel"; onClicked: wb.back() }
                    Label { text: "Enter in the title, or Ctrl+Enter, opens it"; color: Theme.t3; font.pixelSize: Theme.px(11); topPadding: 6 }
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
