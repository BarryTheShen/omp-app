import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T

// The other chats that work in a thread, by name, as the web's (`ThreadChats.tsx`): a click opens the chat, × takes it off
// the thread (never the one that owns it). Seen from a chat it was shared with, that one stands here too, as "This chat".
// Share adds one: both chats then post in the thread, and each hears what the other and you write there.
Flow {
    id: chats
    required property var bench
    /** The thread's summary; null while it is read. */
    required property var summary
    required property bool busy
    /** The room of the line it stands in. */
    required property real room
    readonly property var session: bench.session
    readonly property string owner: summary !== null && summary.owner !== null ? summary.owner : ""
    readonly property var shared: summary !== null ? bench.chatsWith(summary.id) : []
    readonly property var shown: owner !== "" && shared.includes(bench.here) ? [owner].concat(shared) : shared
    function share(chat, on) { bench.threadEdit("share", { id: summary.id, chat: chat, on: on }) }

    spacing: 4
    width: {
        let all = add.visible ? add.implicitWidth : -spacing
        for (let i = 0; i < chips.count; i++) all += (chips.itemAt(i)?.implicitWidth ?? 0) + spacing
        return Math.max(0, Math.min(Math.ceil(all) + 4, room))
    }
    Accessible.role: Accessible.List
    Accessible.name: "Shared with"

    Repeater {
        id: chips
        model: chats.shown
        Rectangle {
            id: chip
            required property string modelData
            readonly property bool itself: modelData === chats.bench.here
            readonly property bool owns: modelData === chats.owner
            readonly property string name: itself ? "This chat" : chats.bench.nameOf(modelData)
            readonly property string stop: "Stop sharing with " + (itself ? "this chat" : name)
            implicitWidth: Math.min(chipRow.implicitWidth + 8 + (owns ? 8 : 2), Theme.px(224), chats.room)
            implicitHeight: Theme.px(24)
            radius: height / 2
            color: Theme.l2
            RowLayout {
                id: chipRow
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: chip.owns ? 8 : 2
                spacing: 4
                Icon { shape: "messages-square"; size: 12; color: Theme.t2 }
                AbstractButton {
                    id: opens
                    Layout.fillWidth: true
                    padding: 0
                    // The chat itself is open already: its name does nothing, and says why.
                    readonly property bool leads: hovered && !chip.itself
                    focusPolicy: chip.itself ? Qt.NoFocus : Qt.StrongFocus
                    text: chip.name
                    Accessible.name: chip.name
                    onClicked: if (!chip.itself) chats.Window.window.openChat(chip.modelData, "")
                    contentItem: Label {
                        text: chip.name
                        textFormat: Text.PlainText
                        color: opens.leads ? Theme.t1 : Theme.t2
                        font.pixelSize: Theme.px(12)
                        font.underline: opens.leads
                        elide: Text.ElideRight
                    }
                    ToolTip.visible: hovered
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: chip.itself ? "Shared with this chat" : "Open " + chip.name
                }
                AbstractButton {
                    id: off
                    visible: !chip.owns
                    implicitWidth: Theme.px(20)
                    implicitHeight: Theme.px(20)
                    enabled: !chats.busy
                    Accessible.name: chip.stop
                    ToolTip.visible: hovered
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: chip.stop
                    onClicked: chats.share(chip.modelData, false)
                    background: Rectangle { radius: height / 2; color: off.hovered ? Theme.l3 : "transparent" }
                    contentItem: Item { Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: off.hovered ? Theme.t1 : Theme.t2 } }
                }
            }
        }
    }
    FactButton {
        id: add
        visible: chats.shared.length < T.SHARES_MAX
        enabled: !chats.busy
        shape: "messages-square"
        shapeSize: 12
        text: "Share"
        tip: "Share with a chat: both work in this thread"
        Accessible.name: "Share with a chat"
        onClicked: choice.open()
        Popup {
            id: choice
            focus: true
            y: parent.height + 4
            margins: 8
            width: Theme.px(288)
            padding: 4
            background: PopSurface { radius: Theme.radius(8) }
            /** The newest chats of the folder of the one that owns it; null while they are read. */
            property var newest: null
            readonly property var names: visible ? T.chatsToShare(newest ?? [], chats.bench.list, chats.shared.concat(chats.owner)) : []
            readonly property var found: {
                const words = field.text.toLowerCase().split(/\s+/)
                return names.filter((chat) => words.every((word) => chat.name.toLowerCase().includes(word)))
            }
            onFoundChanged: list.currentIndex = found.length > 0 ? 0 : -1
            onAboutToShow: {
                field.text = ""
                newest = null
                const folder = chats.bench.folderOf(chats.owner)
                if (folder === "") newest = []
                // No list: the chats with threads are offered alone. A server that shares threads can leave the subagents
                // of the chats out (`host.sessions-without-subagents` is the older of the two).
                else calls.call("A1.sessionFileStore", "listSessions", { folder: folder, limit: 50, withoutSubagents: true },
                    (read) => choice.newest = read.sessions.map((one) => ({ id: one.id, name: one.displayTitle ?? one.title ?? one.firstPrompt ?? "Untitled chat" })),
                    () => choice.newest = [])
            }
            onOpened: field.forceActiveFocus()
            function pick(chat) {
                close()
                chats.share(chat.id, true)
            }
            PortCalls { id: calls }
            ColumnLayout {
                width: choice.availableWidth
                spacing: 4
                AppField {
                    id: field
                    Layout.fillWidth: true
                    Layout.margins: 4
                    Layout.bottomMargin: 0
                    leftPadding: 30
                    placeholderText: "Share with a chat"
                    Accessible.name: "Chat"
                    Icon {
                        anchors.left: parent.left
                        anchors.leftMargin: 8
                        anchors.verticalCenter: parent.verticalCenter
                        shape: "search"
                        opacity: 0.5
                    }
                    Keys.onDownPressed: list.incrementCurrentIndex()
                    Keys.onUpPressed: list.decrementCurrentIndex()
                    onAccepted: if (list.currentIndex >= 0) choice.pick(choice.found[list.currentIndex])
                }
                Label {
                    Layout.fillWidth: true
                    visible: choice.found.length === 0
                    topPadding: 24
                    bottomPadding: 24
                    horizontalAlignment: Text.AlignHCenter
                    text: choice.newest === null ? "Reading the chats…" : "No chat matches."
                    font.pixelSize: Theme.body
                }
                ListView {
                    id: list
                    SmoothScroll {}
                    Layout.fillWidth: true
                    Layout.preferredHeight: Math.min(contentHeight, Theme.px(280))
                    Layout.margins: 4
                    visible: count > 0
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    highlightMoveDuration: 0
                    keyNavigationEnabled: false
                    model: choice.found
                    ScrollBar.vertical: AppScrollBar {}
                    delegate: AbstractButton {
                        id: one
                        required property var modelData
                        required property int index
                        width: ListView.view.width
                        padding: 6
                        leftPadding: 8
                        rightPadding: 8
                        focusPolicy: Qt.NoFocus
                        text: modelData.name
                        Accessible.role: Accessible.ListItem
                        onHoveredChanged: if (hovered) list.currentIndex = index
                        onClicked: choice.pick(modelData)
                        contentItem: Label { text: one.text; textFormat: Text.PlainText; font.pixelSize: Theme.body; elide: Text.ElideRight }
                        background: Rectangle { radius: Theme.radius(4); color: one.ListView.isCurrentItem ? Theme.l2 : "transparent" }
                    }
                }
            }
        }
    }
}
