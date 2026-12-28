import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T

// Every chat's Workbench on the dashboard, as the web's (`DashboardWorkbench.tsx`): on the left the threads of every
// chat, under each chat's name, with the side panel's tabs and search and a chat to narrow it to; on the right the
// thread picked, the side panel's own (`ThreadView`): its questions are answered and written in here as there. A wide
// page never leaves its right half empty: without a pick it shows the list's first thread, which stays while it is in
// the list and counts as read once you press, write or scroll in it. A narrow one shows one at a
// time: the list, then the thread with Threads to go back.
Item {
    id: every
    required property var session
    property string folder: ""
    signal said(string text)

    property string filter: "Open"
    /** The chat it is narrowed to; "" for every chat. */
    property string chat: ""
    property string searchText: ""
    property string picked: ""
    readonly property var query: T.parseQuery(searchText)
    readonly property bool searching: !T.emptyQuery(query)
    /** The page has room for the list and the thread side by side: 896 px of it, the web's `@4xl`. */
    property bool wide: false
    readonly property bool shownPicked: picked !== "" && shared.all.some((thread) => thread.id === picked)
    readonly property string reading: !visible || turns < 2 ? "" : shownPicked ? picked : wide ? standing : ""
    // Shown for the first time, the page comes first, then its list, then the thread beside that, each in a turn of the
    // event loop of its own: together they held the window still for 0.4 s.
    property int turns: 0
    Timer { interval: 16; repeat: true; running: every.visible && every.turns < 2; onTriggered: every.turns += 1 }

    /** Shows a thread, asked from elsewhere on the page (a briefing's link) or in a thread's text. */
    function pick(id) { picked = id }
    /** Shows a thread at one of its questions. */
    function pickAsk(id, ask) {
        shared.askWanted = { thread: id, ask: ask }
        pick(id)
    }
    readonly property alias bench: shared

    Bench {
        id: shared
        session: every.session
        live: every.visible && every.turns > 0
        place: "dashboard"
        folder: every.folder
        onOpenThread: (id) => every.pick(id)
        onBack: every.picked = ""
        onSaid: (text) => every.said(text)
        onPosted: (id, thread, ms) => { if (every.picked === id) every.pick(thread) }
    }
    onQueryChanged: shared.search(query.words)
    onReadingChanged: shared.show(reading)
    // Every chat's threads, closed ones too: the app's start list holds only open and recent closed ones. Once the page
    // shows: it may be made ahead of that (`main.qml`).
    function shows() { if (visible && turns > 0 && session) session.needAllThreads() }
    onVisibleChanged: shows()
    onTurnsChanged: if (turns === 1) shows()
    Component.onCompleted: {
        shows()
        shared.show(reading)
    }
    Component.onDestruction: if (session) session.showThread("dashboard", "")

    readonly property var list: shared.list
    readonly property var knownIds: shared.knownIds
    readonly property var chats: shared.list !== null && shared.list.chats !== undefined ? shared.list.chats : []
    function nameOf(owner) { return owner === null ? "No chat" : shared.nameOf(owner) }
    readonly property var owners: Array.from(new Set(shared.all.filter((thread) => thread.owner !== null).map((thread) => thread.owner)))
    readonly property var ofChat: shared.all.filter((thread) => chat === "" || T.isOf(thread, chat, shared.shares))
    readonly property var mine: ofChat.filter((thread) => T.matchesQuery(thread, query, shared.foundIn(query.words)))
    readonly property var groups: T.byChat(T.filtered(mine, filter))
    /** What it shows without a pick. */
    property string standing: ""
    onGroupsChanged: standing = T.stillFirst(standing, groups)
    /** The part of the page it stands in is on the screen. */
    property bool onScreen: true
    function take() { if (!shownPicked && reading !== "") pick(reading) }
    /** The list's rows: each chat's name, then its threads. */
    readonly property var rows: groups.reduce((all, group) => all.concat([{ owner: group.owner, thread: null, under: false }],
        T.nested(group.threads).map((one) => ({ owner: group.owner, thread: one.thread, under: one.under }))), [])

    /** A workspace of its own height, so a thread's head and its reply box are on the screen together. */
    readonly property real paneHeight: Math.max(320, Math.min(Theme.px(736), (Window.height || 800) - Theme.px(96)))
    implicitHeight: wide || shownPicked ? paneHeight : listColumn.implicitHeight

    ColumnLayout {
        id: listColumn
        visible: every.wide || !every.shownPicked
        width: every.wide ? Math.max(Theme.px(256), (every.width - 12) / 3) : every.width
        height: every.height
        spacing: 8
        Flow {
            Layout.fillWidth: true
            spacing: 8
            Row {
                spacing: 4
                Repeater {
                    model: T.FILTERS
                    PanelButton {
                        required property string modelData
                        text: T.tabName(modelData, every.mine)
                        tab: true
                        pressedLook: every.filter === modelData
                        Accessible.role: Accessible.PageTab
                        onClicked: every.filter = modelData
                    }
                }
            }
            AppSelect {
                width: Math.min(192, listColumn.width)
                model: ["Every chat"].concat(every.owners.map((owner) => every.nameOf(owner)))
                currentIndex: every.owners.indexOf(every.chat) + 1
                Accessible.name: "Chat"
                onActivated: (index) => every.chat = index === 0 ? "" : every.owners[index - 1]
            }
        }
        ThreadSearch {
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.bottomMargin: 6
            text: every.searchText
            threads: every.ofChat
            onEdited: (text) => every.searchText = text
        }
        Label {
            Layout.fillWidth: true
            Layout.leftMargin: 4
            visible: shared.rowProblem !== ""
            text: shared.rowProblem
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            Layout.leftMargin: 4
            Layout.topMargin: 8
            visible: every.groups.length === 0
            WaitProbe { name: "dashboard: threads"; screen: "dashboard"; waiting: shared.list === null }
            text: shared.list === null ? "Reading the threads…"
                : every.searching ? "No " + (every.filter === "Open" ? "open" : "closed") + " thread matches."
                : every.filter === "Open" ? "No open threads." : "No closed threads."
            color: Theme.t3
            font.pixelSize: Theme.body
        }
        ListView {
            id: threads
            SmoothScroll {}
            KeyedRows {
                id: threadRows
                view: threads
                items: every.rows
                keyOf: (item) => item.thread === null ? "chat " + item.owner : item.thread.id
            }
            model: threadRows.model
            Layout.fillWidth: true
            Layout.fillHeight: every.wide
            Layout.preferredHeight: every.wide ? -1 : Math.min(contentHeight, every.paneHeight)
            clip: true
            spacing: 2
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            delegate: Loader {
                id: line
                required property string json
                required property int index
                readonly property var modelData: JSON.parse(json)
                width: ListView.view.width
                sourceComponent: modelData.thread === null ? chatLine : threadLine
                Component {
                    id: chatLine
                    RowLayout {
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            Layout.leftMargin: 4
                            Layout.topMargin: line.index === 0 ? 0 : 6
                            Layout.bottomMargin: 2
                            text: every.nameOf(line.modelData.owner)
                            color: Theme.t2
                            font.pixelSize: Theme.small
                            font.weight: Font.Medium
                            elide: Text.ElideRight
                        }
                        AppButton {
                            Layout.topMargin: line.index === 0 ? 0 : 6
                            Layout.rightMargin: 4
                            Layout.bottomMargin: 2
                            visible: line.modelData.owner !== null
                            size: "xs"
                            variant: "ghost"
                            words: Theme.t3
                            text: "Open chat"
                            onClicked: every.Window.window.openChat(line.modelData.owner, "")
                        }
                    }
                }
                Component {
                    id: threadLine
                    Item {
                        implicitHeight: row.implicitHeight
                        ThreadRow {
                            id: row
                            x: line.modelData.under ? 16 : 0
                            width: parent.width - x
                            bench: shared
                            thread: line.modelData.thread
                            under: line.modelData.under
                            reading: every.reading === line.modelData.thread.id
                            subs: shared.subs[line.modelData.thread.id] ?? null
                            partOf: T.titleOf(shared.all, line.modelData.thread.parent) ?? ""
                            sharedWith: T.sharedWith(line.modelData.thread, shared.shares, line.modelData.owner).map(shared.nameOf)
                            onOpened: every.pick(line.modelData.thread.id)
                        }
                    }
                }
            }
        }
    }
    Rectangle {
        visible: every.wide || every.shownPicked
        x: every.wide ? listColumn.width + 12 : 0
        width: every.width - x
        height: every.paneHeight
        radius: Theme.radius(8)
        color: "transparent"
        border.color: Theme.l2
        ThreadView {
            anchors.fill: parent
            anchors.margins: 1
            visible: every.reading !== ""
            bench: shared
            threadId: every.reading
            listBeside: every.wide
            glance: !every.shownPicked
            onScreen: every.onScreen
            onUsed: every.take()
        }
        PressWatch { anchors.fill: parent; onPressed: every.take() }
        Label {
            anchors.centerIn: parent
            visible: every.reading === ""
            text: "Pick a thread to read it here."
            color: Theme.t3
            font.pixelSize: Theme.body
        }
    }
}
