import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "threads.mjs" as T
import "attach.mjs" as Attach
import "keys.mjs" as KeyTable
import "wbkeys.mjs" as WbKeys

// A chat's Workbench, as the web app's side panel shows it (`WorkbenchPanel.tsx`): the threads of the chat you are in,
// one per piece of work like a repository's issues, in two tabs (Open, what waits on you first; Closed) with New thread
// at the row's end; the search with its filters; what stops the chat; each thread's row; and the message box at the
// foot, whose text opens a thread of its own that the chat takes up. A thread opens in its place (`ThreadView`), New
// thread shows its form. Each chat's place (the list, a thread, the form) comes back when you return to it. What the
// boxes hold is kept while the app runs, until sent.
FocusScope {
    id: wb
    required property var session
    /** The chat's folder, which file links in threads open in. */
    property string folder: ""
    /** Why a link in a thread did not open: the window says it. */
    signal said(string text)

    /** The chat you are in: the Workbench is its. */
    readonly property string here: session.chatId
    readonly property var list: {
        try {
            return session.threads === "" ? null : JSON.parse(session.threads)
        } catch (error) {
            return null
        }
    }
    readonly property var all: list ? list.threads : []
    /** Every thread's id, for linking ids written in texts (`T.linkThreadIds`). */
    readonly property var knownIds: T.knownIds(session.threads)
    readonly property var own: all.filter((thread) => thread.owner === here)
    readonly property var shown: {
        try {
            return session.thread === "" ? null : JSON.parse(session.thread)
        } catch (error) {
            return null
        }
    }
    readonly property var chatAsks: {
        try {
            return JSON.parse(session.asks || "[]")
        } catch (error) {
            return []
        }
    }
    /** What of this chat waits on you (Workbench's button counts it), and its threads with news. */
    readonly property int waitingCount: T.workbenchWaiting(here === "" ? null : here, chatAsks.length, all)
    readonly property int newCount: T.newIn(here === "" ? null : here, all)

    // Where you are in each chat's Workbench, kept while the app runs.
    property var places: ({})
    property var view: ({ kind: "list" })
    property string justOpened: ""
    property string filter: "Open"
    property string searchText: ""
    readonly property var query: T.parseQuery(searchText)
    readonly property bool searching: !T.emptyQuery(query)
    property var found: null
    property string foundFor: ""
    readonly property var shownThreads: {
        const matches = own.filter((thread) => T.matchesQuery(thread, query, foundFor === query.words ? found : null))
        return T.nested(T.filtered(matches, filter))
    }
    readonly property var tabThreads: own.filter((thread) => T.matchesQuery(thread, query, foundFor === query.words ? found : null))
    // The app starts with open threads and recent closed ones: the Closed tab or a search reads every thread, once.
    onFilterChanged: if (filter === "Closed") session.needAllThreads()
    onSearchingChanged: if (searching) session.needAllThreads()

    // What a send is doing, and what the server refused, in each place.
    property string rowProblem: ""
    property bool messageBusy: false
    property string messageProblem: ""
    property bool newBusy: false
    property string newProblem: ""
    property bool threadBusy: false
    property string threadProblem: ""
    property string askBusy: ""
    property var askProblems: ({})
    // The boxes' texts and a card's answers, by key, until sent.
    property var kept: ({})
    // The time, again each minute: rows that say how long ago something moved stay right.
    property double now: Date.now()

    /** What you wrote in a thread went: its box keeps what was typed meanwhile. */
    signal replied(string id, string sent)

    Timer { interval: 60000; running: true; repeat: true; onTriggered: wb.now = Date.now() }
    onListChanged: now = Date.now()

    onHereChanged: {
        setShown(places[here] ?? { kind: "list" })
        compose.text = keptValue("compose:" + here) ?? ""
        rowProblem = ""
    }

    // —— Places ——
    function setShown(next) {
        view = next
        session.showThread(next.kind === "thread" ? next.id : "")
        threadProblem = ""
    }
    function setView(next) {
        if (here !== "") {
            const places2 = Object.assign({}, places)
            places2[here] = next
            places = places2
        }
        justOpened = ""
        setShown(next)
    }
    function openThread(id) { setView({ kind: "thread", id: id }) }
    function back() { setView({ kind: "list" }); listFocus.forceActiveFocus() }
    // Workbench's keys (`wbkeys.mjs`, the web's): whether the keys are in a text field, which takes the letters.
    function typing() {
        const focused = wb.Window.activeFocusItem
        return focused !== null && focused.cursorPosition !== undefined
    }
    // The keys on the list's first thread, else its search (Alt+W, as the web's).
    function focusList() {
        if (here === "" || view.kind !== "list") return
        if (shownThreads.length > 0) {
            threadList.currentIndex = 0
            threadList.forceActiveFocus()
        } else searchField.forceActiveFocus()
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
        justOpened = id
        threadView.focusReply()
    }

    // —— Kept texts ——
    function keptValue(key) { return kept[key] }
    function keep(key, value) {
        if (kept[key] === value) return
        const next = Object.assign({}, kept)
        if (value === "" || value === undefined) delete next[key]
        else next[key] = value
        kept = next
    }

    // —— Calls to the server: each with what to do on its answer and on a refusal ——
    property int callCount: 0
    property var pending: ({})
    function call(method, args, done, failed) { calls([{ method: method, args: args }], done, failed) }
    function calls(list, done, failed) {
        callCount += 1
        const tag = "wb" + callCount
        pending[tag] = { list: list, at: 0, done: done, failed: failed, last: null }
        step(tag)
    }
    function step(tag) {
        const job = pending[tag]
        if (job.at >= job.list.length) {
            delete pending[tag]
            if (job.done) job.done(job.last)
            return
        }
        const one = job.list[job.at]
        session.threadsCall(tag, one.method, JSON.stringify(one.args))
    }
    Connections {
        target: wb.session
        function onThreadsAnswered(tag, result) {
            const job = wb.pending[tag]
            if (job === undefined) return
            job.at += 1
            try {
                job.last = JSON.parse(result)
            } catch (error) {
                job.last = null
            }
            wb.step(tag)
        }
        function onThreadsFailed(tag, words) {
            const job = wb.pending[tag]
            if (job === undefined) return
            delete wb.pending[tag]
            if (job.failed) job.failed(words)
        }
    }

    /** A row's pin, rename, kind or close: a refusal is said above the list until the next one. */
    function edit(method, args) {
        rowProblem = ""
        call(method, args, null, (words) => { wb.rowProblem = words })
    }
    /** The shown thread's state, title, kind or tags. */
    function threadEdit(method, args) {
        threadBusy = true
        threadProblem = ""
        call(method, args, () => { wb.threadBusy = false }, (words) => { wb.threadBusy = false; wb.threadProblem = words })
    }
    function reply(id, text, typed, images) {
        threadBusy = true
        threadProblem = ""
        const args = images !== undefined && images.length > 0 ? { id: id, text: text, images: images } : { id: id, text: text }
        call("message", args, () => {
            wb.threadBusy = false
            wb.replied(id, typed)
        }, (words) => { wb.threadBusy = false; wb.threadProblem = words })
    }
    function sendAnswers(ask, keptKey, list) {
        askBusy = ask
        const problems = Object.assign({}, askProblems)
        delete problems[ask]
        askProblems = problems
        calls(list, () => { wb.askBusy = ""; wb.keep(keptKey, undefined) }, (words) => {
            wb.askBusy = ""
            const next = Object.assign({}, wb.askProblems)
            next[ask] = words
            wb.askProblems = next
        })
    }
    function openFromBox() {
        const typed = compose.text
        const sent = composePics.payload(typed)
        const message = T.threadFromMessage(sent.text)
        if (message === null || messageBusy || here === "") return
        messageBusy = true
        messageProblem = ""
        // Not always a question: the chat that takes it sorts it, and names it (its title is the start of the message).
        const args = { title: message.title, text: message.text, kind: "new", fromMessage: true, to: { kind: "chat", threadId: here } }
        if (sent.images.length > 0) args.images = sent.images
        call("open", args,
             (thread) => {
                 wb.messageBusy = false
                 compose.text = T.afterSend(compose.text, typed)
                 composePics.clear()
                 wb.opened(thread.id)
             },
             (words) => { wb.messageBusy = false; wb.messageProblem = words })
    }
    function openFromForm() {
        const form = keptValue("new:" + here) ?? { title: "", kind: "new", text: "" }
        if (form.title.trim() === "" || newBusy) return
        newBusy = true
        newProblem = ""
        const chat = here
        call("open", { title: form.title.trim(), kind: form.kind, text: form.text.trim(), to: { kind: "chat", threadId: chat } },
             (thread) => {
                 wb.newBusy = false
                 wb.keep("new:" + chat, undefined)
                 wb.opened(thread.id)
             },
             (words) => { wb.newBusy = false; wb.newProblem = words })
    }
    function changeForm(fields) {
        const form = keptValue("new:" + here) ?? { title: "", kind: "new", text: "" }
        keep("new:" + here, Object.assign({}, form, fields))
    }

    // The words search every entry on the server, a moment after the typing stops.
    Timer {
        id: searchTimer
        interval: 200
        onTriggered: {
            const words = wb.query.words
            if (words === "") return
            wb.call("search", { query: words }, (result) => {
                if (wb.query.words !== words) return
                wb.found = new Set(result.ids)
                wb.foundFor = words
            }, null)
        }
    }
    onQueryChanged: if (query.words !== foundFor) searchTimer.restart()

    // Each kind's icon and each event's, the web's (`KIND_ICONS` and the timeline's in `WorkbenchPanel.tsx`): `Icon.qml`
    // names; none for one the web does not know either.
    function kindIcon(kind) {
        return ({ "new": "circle-dashed", bug: "bug", feature: "sparkles", task: "list-checks",
                  question: "message-circle-question-mark", briefing: "newspaper" })[kind] ?? ""
    }
    function eventIcon(icon) {
        return ({ open: "circle-dot", closed: "circle-check", steps: "list-checks", link: "chevron-right", tag: "tag",
                  title: "pencil" })[icon] ?? ""
    }

    /** What stops the chat until you answer, as above its message box and answered in either place. */
    property Component stopsComponent: Component {
        ColumnLayout {
            spacing: 6
            Label { text: "The chat waits for you"; color: Theme.warn; font.pixelSize: Theme.px(11); font.weight: Font.Medium }
            AskCard {
                Layout.fillWidth: true
                request: wb.chatAsks.length > 0 ? wb.chatAsks[0] : ({ id: "", method: "", params: {}, title: "" })
                waiting: Math.max(0, wb.chatAsks.length - 1)
                maxHeight: 420
                onAnswered: (answer) => wb.session.answer(request.id, JSON.stringify(answer))
            }
        }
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
                const action = WbKeys.listAction(WbKeys.pressOf(event.key, event.text, event.modifiers, wb.typing(),
                                                                searchField.activeFocus))
                if (action === null) return
                event.accepted = true
                if (action === "new") wb.setView({ kind: "new" })
                else if (action === "search") searchField.forceActiveFocus()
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
                // The search: words, and filters typed among them (the Filter menu writes the same words).
                RowLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.rightMargin: 8
                    Layout.bottomMargin: 6
                    spacing: 4
                    TextField {
                        id: searchField
                        Layout.fillWidth: true
                        implicitHeight: 32
                        text: wb.searchText
                        placeholderText: "Search, or kind:bug tag:ios"
                        Accessible.name: "Search threads"
                        color: Theme.t1
                        placeholderTextColor: Theme.t3
                        selectionColor: Theme.accentFill
                        font.pixelSize: Theme.px(13)
                        leftPadding: 28
                        rightPadding: 28
                        background: Rectangle { implicitHeight: 32; radius: Theme.radius(6); color: "transparent"; border.color: searchField.activeFocus ? Theme.accent : Theme.l3 }
                        Icon {
                            anchors.left: parent.left
                            anchors.leftMargin: 8
                            anchors.verticalCenter: parent.verticalCenter
                            shape: "search"
                            size: 14
                            color: Theme.t3
                        }
                        onTextEdited: wb.searchText = text
                        Keys.onEscapePressed: (event) => {
                            if (text === "") { event.accepted = false; return }
                            event.accepted = true
                            wb.searchText = ""
                        }
                        ToolButton {
                            id: clearSearch
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            visible: wb.searchText !== ""
                            implicitWidth: 22
                            implicitHeight: 22
                            Accessible.name: "Clear the search"
                            onClicked: wb.searchText = ""
                            background: Rectangle { radius: Theme.radius(5); color: clearSearch.hovered ? Theme.l1 : "transparent" }
                            contentItem: Item {
                                Icon { anchors.centerIn: parent; shape: "x"; size: 14; color: clearSearch.hovered ? Theme.t1 : Theme.t3 }
                            }
                        }
                    }
                    PanelButton {
                        shape: "list-filter"
                        tip: "Filter"
                        outlined: true
                        implicitWidth: 32
                        implicitHeight: 32
                        onClicked: filterMenu.popup()
                        Menu {
                            id: filterMenu
                            MenuItem {
                                text: "Waiting on me"
                                checkable: true
                                checked: T.hasFilter(wb.searchText, "is:waiting")
                                onTriggered: wb.searchText = T.toggleFilter(wb.searchText, "is:waiting")
                            }
                            MenuSeparator {}
                            MenuItem { text: "Kind"; enabled: false }
                            Repeater {
                                model: [["bug", "Bug"], ["feature", "Feature"], ["task", "Task"], ["question", "Question"], ["new", "New (not sorted)"]]
                                MenuItem {
                                    required property var modelData
                                    text: modelData[1]
                                    checkable: true
                                    checked: T.hasFilter(wb.searchText, "kind:" + modelData[0])
                                    onTriggered: wb.searchText = T.toggleFilter(wb.searchText, "kind:" + modelData[0])
                                }
                            }
                            MenuSeparator {}
                            MenuItem { text: "Tags"; enabled: false }
                            MenuItem {
                                text: "No tags yet: add one in a thread."
                                enabled: false
                                visible: T.tagsInUse(wb.own).length === 0
                            }
                            Repeater {
                                model: T.tagsInUse(wb.own)
                                MenuItem {
                                    required property string modelData
                                    text: "#" + modelData
                                    checkable: true
                                    checked: T.hasFilter(wb.searchText, "tag:" + modelData)
                                    onTriggered: wb.searchText = T.toggleFilter(wb.searchText, "tag:" + modelData)
                                }
                            }
                        }
                    }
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
                    ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: 8 }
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
                            sourceComponent: wb.stopsComponent
                        }
                        Label {
                            Layout.fillWidth: true
                            Layout.leftMargin: 12
                            visible: wb.rowProblem !== ""
                            text: wb.rowProblem
                            color: Theme.bad
                            font.pixelSize: Theme.px(11)
                            wrapMode: Text.Wrap
                        }
                        Label {
                            Layout.fillWidth: true
                            Layout.leftMargin: 12
                            visible: wb.shownThreads.length === 0 && !(wb.filter === "Open" && !wb.searching && wb.chatAsks.length > 0)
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
                        bench: wb
                        keyed: ListView.isCurrentItem && threadList.activeFocus
                        thread: modelData.thread
                        under: modelData.under
                        subs: T.subsOf(wb.all, modelData.thread.id)
                        partOf: T.titleOf(wb.all, modelData.thread.parent) ?? ""
                        onOpened: wb.openThread(modelData.thread.id)
                    }
                }
                // The message box: what you type opens a thread of its own, and the chat answers there.
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.margins: 8
                    spacing: 4
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: composeColumn.implicitHeight + 12
                        radius: Theme.radius(10)
                        color: Theme.card
                        border.color: compose.activeFocus || composeDrop.containsDrag ? Theme.l4 : Theme.l3
                        // Pictures dropped on the box go in at the caret, as the web's box takes them.
                        DropArea {
                            id: composeDrop
                            anchors.fill: parent
                            onEntered: (drag) => { drag.accepted = drag.hasUrls }
                            onDropped: (drop) => {
                                if (!drop.hasUrls) return
                                const addresses = []
                                for (const address of drop.urls) addresses.push(String(address))
                                composePics.addPaths(Attach.copiedPaths(addresses.join("\n"), ""))
                                drop.accept(Qt.CopyAction)
                            }
                        }
                        ColumnLayout {
                            id: composeColumn
                            x: 8
                            y: 6
                            width: parent.width - 16
                            spacing: 0
                            BoxPictures {
                                id: composePics
                                Layout.fillWidth: true
                                Layout.bottomMargin: 6
                                session: wb.session
                                box: compose
                            }
                            RowLayout {
                                id: composeRow
                                Layout.fillWidth: true
                                spacing: 6
                                ScrollView {
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: Math.min(200, compose.implicitHeight)
                                    TextArea {
                                        id: compose
                                        placeholderText: "Tell this chat what you want…"
                                        Accessible.name: "Message the Workbench"
                                        wrapMode: TextEdit.Wrap
                                        color: Theme.t1
                                        placeholderTextColor: Theme.t3
                                        selectionColor: Theme.accentFill
                                        font.pixelSize: Theme.px(13)
                                        background: null
                                        onTextChanged: if (wb.here !== "") wb.keep("compose:" + wb.here, text)
                                        Keys.onPressed: (event) => {
                                            if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)) {
                                                event.accepted = true
                                                wb.openFromBox()
                                            } else if (event.matches(StandardKey.Paste)) {
                                                event.accepted = composePics.paste()
                                            }
                                        }
                                    }
                                }
                            }
                            RowLayout {
                                Layout.fillWidth: true
                                Layout.topMargin: 2
                                spacing: 4
                                Label {
                                    Layout.fillWidth: true
                                    text: wb.messageProblem !== "" ? wb.messageProblem : composePics.problem !== "" ? composePics.problem
                                        : wb.messageBusy ? "Opening a thread…" : "Opens a thread"
                                    color: wb.messageProblem !== "" || composePics.problem !== "" ? Theme.bad : Theme.t3
                                    font.pixelSize: Theme.px(11)
                                    elide: Text.ElideRight
                                }
                                ToolButton {
                                    implicitWidth: 28
                                    implicitHeight: 28
                                    Accessible.name: "Add images"
                                    ToolTip.visible: hovered
                                    ToolTip.text: "Add images"
                                    onClicked: composePics.pick()
                                    contentItem: Item {
                                        Icon { anchors.centerIn: parent; shape: "image-plus"; size: 16; color: parent.parent.hovered ? Theme.t1 : Theme.t3 }
                                    }
                                    background: Rectangle { radius: Theme.radius(4); color: parent.hovered ? Theme.l1 : "transparent" }
                                }
                                RoundSend {
                                    enabled: !wb.messageBusy && T.threadFromMessage(compose.text) !== null
                                    tip: "Open a thread for it (Enter)"
                                    onClicked: wb.openFromBox()
                                }
                            }
                        }
                    }
                    Label {
                        Layout.fillWidth: true
                        visible: wb.messageProblem !== ""
                        text: wb.messageProblem
                        color: Theme.bad
                        font.pixelSize: Theme.px(11)
                        wrapMode: Text.Wrap
                    }
                }
            }
        }

        // —— A thread ——
        ThreadView {
            id: threadView
            bench: wb
            threadId: wb.view.kind === "thread" ? wb.view.id : ""
        }

        // —— New thread ——
        FocusScope {
            id: newForm
            readonly property var form: wb.keptValue("new:" + wb.here) ?? { title: "", kind: "new", text: "" }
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
                                    shape: wb.kindIcon(kindChip.modelData.kind)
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
