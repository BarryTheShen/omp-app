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
    objectName: row.item.mark === "paused" ? "paused" : ""
    required property var item
    property var session
    /** The app's session: it changes the list, and says what came of it (a second window's told nobody). */
    required property var appSession
    /** A window of this workspace shows the chat: a small dot after its title (the web's `open`). */
    property bool shown: false
    /** Delete and a running chat's Stop ask first: the window holds the dialogs. */
    signal askDelete(var item)
    signal askStop(var item)
    /** Something is asked of the list now: what was said of the last one goes. */
    signal acting()
    /** Opening the chat: the window decides where (`openChat` in `main.qml`: the window showing it comes to the front);
     *  `how` is "front", "behind" (Ctrl, the middle button) or "beside" (Alt), as the web's list. */
    signal openWanted(string id, string sessionFile, string how)

    /** The session's chat does not show (the dashboard is in its window's place): no row is the one in use. */
    property bool covered: false
    readonly property bool selected: !covered && item.id === session.chatId
    readonly property var entries: ChatList.menuOf(item)
    property bool renaming: false
    /** A new title on its way to omp: shown already, muted until the list has it. */
    property string pending: ""

    height: item.place ? 44 : 32
    radius: Theme.radius(6)
    color: renaming ? Theme.l1 : selected ? Theme.l2 : hover.hovered || menuOpen ? Theme.l1 : "transparent"
    Accessible.role: Accessible.Button
    Accessible.name: ChatList.spoken(pending === "" ? item : Object.assign({}, item, { title: pending }))
    // By keyboard as the web's row buttons: Tab reaches it, Enter or Space opens the chat, the Menu key or Shift+F10
    // its menu. The rows took no focus, so the list could not be used without a mouse (live test, round 7).
    activeFocusOnTab: !renaming
    border.width: renaming ? 1 : activeFocus ? 2 : 0
    border.color: Theme.accent
    function openIt(modifiers) {
        if (renaming) return
        const how = modifiers & Qt.AltModifier ? "beside" : modifiers & (Qt.ControlModifier | Qt.MetaModifier) ? "behind" : "front"
        row.openWanted(item.id, item.sessionFile || "", how)
    }
    function showMenu() { if (entries.length > 0) popMenu(row, 8, row.height) }
    // The menu is made the first time it opens: made with every row, its items took most of the time the list needed to
    // draw again (a chat opened, a workspace changed: about 60 ms of every such change, round 28).
    property var menu: null
    readonly property bool menuOpen: menu !== null && menu.opened
    function popMenu(at, x, y) {
        if (menu === null) menu = menuMaker.createObject(row)
        if (at === undefined) menu.popup()
        else menu.popup(at, x, y)
    }
    Keys.onReturnPressed: (event) => openIt(event.modifiers)
    Keys.onEnterPressed: (event) => openIt(event.modifiers)
    Keys.onSpacePressed: (event) => openIt(event.modifiers)
    Keys.onMenuPressed: showMenu()
    Keys.onTabPressed: stepFocus(1)
    Keys.onBacktabPressed: stepFocus(-1)
    Keys.onDownPressed: stepFocus(1)
    Keys.onUpPressed: stepFocus(-1)
    Keys.onPressed: (event) => {
        if (event.key === Qt.Key_F10 && event.modifiers === Qt.ShiftModifier) {
            showMenu()
            event.accepted = true
        }
    }
    /** The next (1) or previous (-1) row should take the focus (the list knows where that is). */
    signal stepFocus(int step)
    onItemChanged: if (pending !== "" && item.title === pending) pending = ""
    // Refused, or no server to ask: the old name is back (the list says why).
    Connections {
        target: row.appSession
        enabled: row.pending !== ""
        function onListSaid(text, problem) { if (problem) row.pending = "" }
    }

    function act(action) {
        row.acting()
        if (action === "pin") appSession.setPinned(item.id, !item.pinned)
        else if (action === "rename") {
            renaming = true
        } else if (action === "stop") {
            if (item.stop === "now") appSession.stopRunning(item.id)
            else row.askStop(item)
        } else if (action === "todo") appSession.addTodo(item.id, item.title)
        else if (action === "delete") row.askDelete(item)
    }

    /** Enter or leaving the field saves the title; Esc leaves it as it was. */
    function finishRename(save) {
        if (!renaming) return
        const typed = field.item.text.trim()
        renaming = false
        if (save && typed !== "" && typed !== item.title) {
            pending = typed
            row.acting()
            appSession.renameChat(item.id, typed)
        }
    }

    HoverHandler { id: hover; acceptedDevices: Theme.pointers }
    TapHandler {
        id: press
        acceptedButtons: Qt.LeftButton
        onTapped: row.openIt(press.point.modifiers)
    }
    TapHandler {
        acceptedDevices: Theme.pointers
        acceptedButtons: Qt.MiddleButton
        onTapped: row.openIt(Qt.ControlModifier)
    }
    TapHandler {
        acceptedDevices: Theme.pointers
        acceptedButtons: Qt.RightButton
        onTapped: if (row.entries.length > 0) row.popMenu()
    }
    TapHandler {
        acceptedDevices: PointerDevice.TouchScreen
        onLongPressed: if (row.entries.length > 0) row.popMenu()
    }
    /** The row is dragged onto the windows (`main.qml` chatDropAt): where the pointer is, in the window; then let go. */
    signal dragMoved(point scene)
    signal dragDropped(point scene)
    property point dragAt
    // A chat dragged from the list opens where it is let go (#2771), as the web's rows (`startChatDrag`). The list
    // scrolls with the wheel; a drag of a row is the row's.
    DragHandler {
        target: null
        enabled: !row.renaming
        grabPermissions: PointerHandler.CanTakeOverFromAnything
        onCentroidChanged: if (active) {
            row.dragAt = centroid.scenePosition
            row.dragMoved(row.dragAt)
        }
        onActiveChanged: if (!active) row.dragDropped(row.dragAt)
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
                color: row.item.mark === "waiting" ? Theme.warnBase : Theme.live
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

        // Made as the title is edited; the buttons under it once the pointer is on the row: with every row they were half
        // of the time the list took to come.
        Loader {
            id: field
            Layout.fillWidth: true
            active: row.renaming
            visible: active
            sourceComponent: renameField
            onLoaded: {
                item.text = row.item.title
                item.forceActiveFocus()
                item.selectAll()
            }
        }
        Component { id: renameField; TextField {
            Accessible.name: "Rename"
            color: Theme.t1
            selectionColor: Theme.accentFill
            selectedTextColor: "#ffffff"
            font.pixelSize: Theme.px(13)
            leftPadding: 0
            rightPadding: 8
            // The whole row is the field: the row draws its fill and line.
            background: null
            Keys.onReturnPressed: row.finishRename(true)
            Keys.onEnterPressed: row.finishRename(true)
            Keys.onEscapePressed: row.finishRename(false)
            onActiveFocusChanged: if (!activeFocus) row.finishRename(true)
        } }

        Rectangle {
            visible: row.shown && !row.renaming
            implicitWidth: 6
            implicitHeight: 6
            radius: 3
            color: Theme.t3
        }
        // Pin and ⋯, 24 px each, shown while the row is hovered (`REVEAL`: their room is kept, so the title never moves).
        Loader {
            Layout.preferredWidth: 24
            Layout.preferredHeight: 24
            visible: row.item.menu && !row.renaming
            active: hover.hovered && !row.menuOpen
            sourceComponent: pinButton
        }
        Loader {
            id: more
            Layout.leftMargin: -8
            Layout.preferredWidth: 24
            Layout.preferredHeight: 24
            visible: row.entries.length > 0 && !row.renaming
            active: hover.hovered || row.menuOpen
            sourceComponent: moreButton
        }
    }
    Component {
        id: pinButton
        RowButton {
            shape: row.item.pinned ? "pin-off" : "pin"
            tip: row.item.pinned ? "Unpin" : "Pin"
            onClicked: row.act("pin")
        }
    }
    Component {
        id: moreButton
        RowButton {
            shape: "ellipsis"
            tip: "More"
            lit: hovered || row.menuOpen
            onClicked: row.popMenu(more, 0, more.height + 4)
        }
    }

    Component {
        id: menuMaker
        AppMenu {
            Repeater {
                model: row.entries
                AppMenuItem {
                    required property var modelData
                    text: modelData.text
                    shape: modelData.shape
                    danger: modelData.danger === true
                    onTriggered: row.act(modelData.action)
                }
            }
        }
    }

    component RowButton: ToolButton {
        id: button
        property string tip: text
        /** An icon instead of the text (`Icon.qml`). */
        property string shape: ""
        /** Drawn as if pointed at: its menu is open. */
        property bool lit: hovered
        implicitWidth: 24
        implicitHeight: 24
        padding: 0
        Accessible.name: tip
        ToolTip.visible: hovered && tip !== text
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
        contentItem: Item {
            implicitWidth: button.shape !== "" ? glyph.implicitWidth : words.implicitWidth
            implicitHeight: words.implicitHeight
            Icon { id: glyph; anchors.centerIn: parent; visible: button.shape !== ""; shape: button.shape; size: 14; color: button.lit ? Theme.t1 : Theme.t3 }
            Label {
                id: words
                anchors.verticalCenter: parent.verticalCenter
                visible: button.shape === ""
                text: button.text
                color: button.lit ? Theme.t1 : Theme.t3
                font.pixelSize: Theme.px(11)
            }
        }
        background: Rectangle { radius: Theme.radius(4); color: button.lit ? Theme.l2 : "transparent" }
    }
}
