import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "chatlist.mjs" as ChatList

// A chat's row in the list, as the web app's `ChatRow` (`sidebar/Sidebar.tsx`): its mark (waiting, paused, running,
// continuing), the title (and, for a chat running in another folder, that folder's name under it), Pin and ⋯ while
// hovered, the same menu on a right click, and the title edited in place to rename it.
Rectangle {
    id: row
    required property var item
    property var session
    /** A window of this workspace shows the chat: a small dot after its title (the web's `open`). */
    property bool shown: false
    /** Delete and a running chat's Stop ask first: the window holds the dialogs. */
    signal askDelete(var item)
    signal askStop(var item)

    readonly property bool selected: item.id === session.chatId
    readonly property var entries: ChatList.menuOf(item)
    property bool renaming: false
    /** A new title on its way to omp: shown already, muted until the list has it. */
    property string pending: ""

    height: item.place ? 44 : 32
    radius: Theme.radius(6)
    color: selected ? Theme.l2 : hover.hovered || menu.opened ? Theme.l1 : "transparent"
    Accessible.role: Accessible.Button
    Accessible.name: ChatList.spoken(item)
    onItemChanged: if (pending !== "" && item.title === pending) pending = ""

    function act(action) {
        if (action === "pin") session.setPinned(item.id, !item.pinned)
        else if (action === "rename") {
            field.text = item.title
            renaming = true
            field.forceActiveFocus()
            field.selectAll()
        } else if (action === "stop") {
            if (item.stop === "now") session.stopRunning(item.id)
            else row.askStop(item)
        } else if (action === "todo") session.addTodo(item.id, item.title)
        else if (action === "delete") row.askDelete(item)
    }

    /** Enter or leaving the field saves the title; Esc leaves it as it was. */
    function finishRename(save) {
        if (!renaming) return
        renaming = false
        const typed = field.text.trim()
        if (save && typed !== "" && typed !== item.title) {
            pending = typed
            session.renameChat(item.id, typed)
        }
    }

    HoverHandler { id: hover }
    TapHandler {
        acceptedButtons: Qt.LeftButton
        onTapped: if (!row.renaming) row.session.openChat(row.item.id, row.item.sessionFile || "")
    }
    TapHandler {
        acceptedButtons: Qt.RightButton
        onTapped: if (row.entries.length > 0) menu.popup()
    }

    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: 8
        anchors.rightMargin: 4
        spacing: 8

        // The mark: a pause sign (drawn: not every font has ⏸), a clock while the app waits for a usage limit to reset,
        // else a dot.
        // The web's mark (`size-1.5` dot, `size-3` icon): 6 px wide for the dot, empty for a chat in no state, 12 px for
        // the paused or continuing icon.
        Item {
            readonly property bool iconic: row.item.mark === "paused" || row.item.mark === "continuing"
            Layout.preferredWidth: iconic ? 12 : 6
            Layout.preferredHeight: 12
            Icon {
                anchors.centerIn: parent
                visible: row.item.mark === "paused"
                shape: "pause"
                size: 12
                color: Theme.warn
            }
            Icon {
                anchors.centerIn: parent
                visible: row.item.mark === "continuing"
                shape: "clock"
                size: 12
                color: Theme.t2
            }
            Rectangle {
                anchors.centerIn: parent
                visible: row.item.mark === "waiting" || row.item.mark === "running"
                width: 6
                height: 6
                radius: 3
                color: row.item.mark === "waiting" ? Theme.warn : Theme.live
            }
        }

        ColumnLayout {
            Layout.fillWidth: true
            visible: !row.renaming
            spacing: 0
            Label {
                Layout.fillWidth: true
                text: row.pending !== "" ? row.pending : row.item.title
                color: row.pending !== "" ? Theme.t3 : row.selected || hover.hovered ? Theme.t1 : Theme.t2
                font.pixelSize: Theme.px(13)
                elide: Text.ElideRight
            }
            Label {
                Layout.fillWidth: true
                visible: !!row.item.place
                text: row.item.place || ""
                color: Theme.t3
                font.pixelSize: Theme.px(11)
                elide: Text.ElideRight
            }
        }

        TextField {
            id: field
            Layout.fillWidth: true
            visible: row.renaming
            Accessible.name: "Rename"
            color: Theme.t1
            selectionColor: Theme.accentFill
            selectedTextColor: "#ffffff"
            font.pixelSize: Theme.px(13)
            leftPadding: 4
            rightPadding: 4
            background: Rectangle { radius: Theme.radius(4); color: Theme.panel; border.color: Theme.accent }
            Keys.onReturnPressed: row.finishRename(true)
            Keys.onEnterPressed: row.finishRename(true)
            Keys.onEscapePressed: row.finishRename(false)
            onActiveFocusChanged: if (!activeFocus) row.finishRename(true)
        }

        Rectangle {
            visible: row.shown && !row.renaming
            implicitWidth: 6
            implicitHeight: 6
            radius: 3
            color: Theme.t3
        }
        // Pin and ⋯, 24 px each, shown while the row is hovered (`REVEAL`: their room is kept, so the title never moves).
        RowButton {
            visible: row.item.menu && !row.renaming
            opacity: hover.hovered || menu.opened ? 1 : 0
            shape: row.item.pinned ? "pin-off" : "pin"
            tip: row.item.pinned ? "Unpin" : "Pin"
            onClicked: row.act("pin")
        }
        RowButton {
            id: more
            Layout.leftMargin: -8
            visible: row.entries.length > 0 && !row.renaming
            opacity: hover.hovered || menu.opened ? 1 : 0
            shape: "ellipsis"
            tip: "More"
            onClicked: menu.popup(more, 0, more.height)
        }
    }

    Menu {
        id: menu
        background: Rectangle { implicitWidth: 200; radius: Theme.radius(8); color: Theme.card; border.color: Theme.l3 }
        Repeater {
            model: row.entries
            MenuItem {
                id: entry
                required property var modelData
                text: modelData.text
                onTriggered: row.act(modelData.action)
                contentItem: Label {
                    leftPadding: 4
                    text: entry.text
                    color: entry.modelData.action === "delete" ? Theme.bad : Theme.t1
                    font.pixelSize: Theme.px(13)
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    implicitWidth: 200
                    implicitHeight: 30
                    radius: Theme.radius(6)
                    color: entry.highlighted ? Theme.l2 : "transparent"
                }
            }
        }
    }

    component RowButton: ToolButton {
        id: button
        property string tip: text
        /** An icon instead of the text (`Icon.qml`). */
        property string shape: ""
        implicitWidth: 24
        implicitHeight: 24
        padding: 0
        Accessible.name: tip
        ToolTip.visible: hovered && tip !== text
        ToolTip.text: tip
        contentItem: Item {
            implicitWidth: button.shape !== "" ? glyph.implicitWidth : words.implicitWidth
            implicitHeight: words.implicitHeight
            Icon { id: glyph; anchors.centerIn: parent; visible: button.shape !== ""; shape: button.shape; size: 14; color: button.hovered ? Theme.t1 : Theme.t3 }
            Label {
                id: words
                anchors.verticalCenter: parent.verticalCenter
                visible: button.shape === ""
                text: button.text
                color: button.hovered ? Theme.t1 : Theme.t3
                font.pixelSize: Theme.px(11)
            }
        }
        background: Rectangle { radius: Theme.radius(4); color: button.hovered ? Theme.l2 : "transparent" }
    }
}
