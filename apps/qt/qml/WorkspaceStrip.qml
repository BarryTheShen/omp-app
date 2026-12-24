import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// The window's workspaces as tabs (#14 P5), as the web's tab strip (`workspace/TabStrip.tsx`): each named after its
// first pane's chat ("New workspace" while it has none), the active one raised, × to close it, and + for a new one.
RowLayout {
    id: strip
    objectName: "tabs"
    required property var appSession
    /** The window's chats, to name a workspace after its first pane's chat. */
    required property var chats
    /** The open chat's title, for the active workspace. */
    required property string openTitle
    /** The workspace being renamed (`main.qml`'s, one for its row in the list and its tab here). */
    property string renaming: ""
    signal renameWanted(string id)
    readonly property var tabs: {
        try { return JSON.parse(appSession.workspaces || "[]") } catch (error) { return [] }
    }
    readonly property int count: tabs.length
    /** The window shows its workspaces here while the chat list is hidden (the list holds them while it shows). */
    property bool shown: true
    visible: shown && count > 0
    spacing: 2
    Accessible.role: Accessible.PageTabList
    Accessible.name: "Workspaces"

    /** Its name, else its first chat's title, as the list's rows say it (`workspaceItems` in `main.qml`). */
    function labelOf(tab) {
        if (tab.title || tab.firstTitle) return tab.title || tab.firstTitle
        if (tab.active && openTitle !== "") return openTitle
        const chat = tab.firstThreadId ? chats.find((each) => each.id === tab.firstThreadId) : undefined
        return chat !== undefined && chat.title ? chat.title : "New workspace"
    }

    /** Brings the shown one into sight. The strip's own, not its tab's: a tab made anew before it ran was gone by then. */
    function showActive() {
        const at = tabs.findIndex((tab) => tab.active === true)
        if (at >= 0 && tabItems.count > at) tabRow.show(tabItems.itemAt(at))
    }

    // More of them than there is room for scroll sideways, the shown one in sight.
    Flickable {
        id: tabRow
        Layout.fillWidth: true
        Layout.maximumWidth: tabLine.implicitWidth
        Layout.alignment: Qt.AlignBottom
        implicitHeight: 32
        contentWidth: tabLine.implicitWidth
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.HorizontalFlick
        function show(item) { contentX = Math.max(0, Math.min(item.x, Math.max(contentX, item.x + item.width - width))) }
        WheelHandler {
            acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
            onWheel: (event) => {
                const by = event.angleDelta.x !== 0 ? event.angleDelta.x : event.angleDelta.y
                tabRow.contentX = Math.max(0, Math.min(tabRow.contentWidth - tabRow.width, tabRow.contentX - by / 2))
            }
        }
        Row {
            id: tabLine
            spacing: 2
            Repeater {
                id: tabItems
                model: strip.tabs
                delegate: Rectangle {
                    id: tabItem
                    required property var modelData
                    readonly property string label: strip.labelOf(modelData)
                    readonly property bool renaming: strip.renaming === modelData.id
                    width: Math.max(96, Math.min(224, tabParts.implicitWidth + 16))
                    height: 32
                    topLeftRadius: Theme.radius(8)
                    topRightRadius: Theme.radius(8)
                    color: modelData.active ? Theme.panel : tabHover.hovered ? Theme.l1 : "transparent"
                    Accessible.role: Accessible.PageTab
                    Accessible.name: label
                    Component.onCompleted: if (modelData.active) Qt.callLater(strip.showActive)
                    HoverHandler { id: tabHover; acceptedDevices: Theme.pointers }
                    // A click shows it, a double click renames it, a middle click closes it.
                    TapHandler {
                        enabled: !tabItem.renaming
                        onTapped: strip.appSession.activateWorkspace(tabItem.modelData.id)
                        onDoubleTapped: strip.renameWanted(tabItem.modelData.id)
                    }
                    TapHandler { acceptedDevices: Theme.pointers; acceptedButtons: Qt.MiddleButton; onTapped: strip.appSession.closeWorkspace(tabItem.modelData.id) }
                    ToolTip.visible: tabHover.hovered && tabItem.modelData.preview === true && !tabItem.renaming
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: "Preview: the next chat you open from the list takes its place. Type in it, or pin it, to keep it."
                    RowLayout {
                        id: tabParts
                        anchors.fill: parent
                        anchors.leftMargin: 12
                        anchors.rightMargin: 4
                        spacing: 4
                        Icon { visible: tabItem.modelData.pinned === true && !tabItem.renaming; shape: "pin-filled"; size: 12; color: Theme.t3 }
                        Label {
                            visible: !tabItem.renaming
                            Layout.fillWidth: true
                            text: tabItem.label
                            textFormat: Text.PlainText
                            elide: Text.ElideRight
                            color: tabItem.modelData.active || tabHover.hovered ? Theme.t1 : Theme.t2
                            font.pixelSize: Theme.small
                            font.italic: tabItem.modelData.preview === true
                        }
                        // Enter keeps the name, Esc leaves it; an empty name goes back to its first chat's title.
                        TextField {
                            visible: tabItem.renaming
                            Layout.fillWidth: true
                            Layout.preferredWidth: 160
                            Accessible.name: "Rename the workspace"
                            color: Theme.t1
                            selectionColor: Theme.accentFill
                            selectedTextColor: "#ffffff"
                            font.pixelSize: Theme.small
                            leftPadding: 4
                            rightPadding: 4
                            topPadding: 2
                            bottomPadding: 2
                            background: Rectangle { radius: Theme.radius(4); color: Theme.panel; border.color: Theme.accent }
                            function finish(keep) {
                                if (!tabItem.renaming) return
                                // The rename makes the tabs again at once, and this one with them: what it needs first.
                                const id = tabItem.modelData.id
                                const name = text
                                const app = strip.appSession
                                strip.renameWanted("")
                                if (keep) app.renameWorkspace(id, name)
                            }
                            function start() {
                                text = tabItem.modelData.title || tabItem.label
                                forceActiveFocus()
                                selectAll()
                            }
                            onVisibleChanged: if (visible) start()
                            Keys.onReturnPressed: finish(true)
                            Keys.onEnterPressed: finish(true)
                            Keys.onEscapePressed: finish(false)
                            onActiveFocusChanged: if (!activeFocus) finish(true)
                        }
                        ToolButton {
                            id: closeButton
                            visible: !tabItem.renaming
                            opacity: tabHover.hovered ? 1 : 0
                            containmentMask: opacity > 0 ? null : Theme.nowhere
                            implicitWidth: 20
                            implicitHeight: 20
                            Accessible.name: "Close workspace"
                            ToolTip.visible: hovered
                            ToolTip.delay: Theme.tipDelay
                            ToolTip.text: "Close the workspace " + tabItem.label
                            onClicked: strip.appSession.closeWorkspace(tabItem.modelData.id)
                            contentItem: Item {
                                Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: closeButton.hovered ? Theme.t1 : Theme.t3 }
                            }
                            background: Rectangle { radius: Theme.radius(4); color: closeButton.hovered ? Theme.l2 : "transparent" }
                        }
                    }
                }
            }
        }
    }
    ToolButton {
        id: addButton
        objectName: "new-workspace"
        Layout.alignment: Qt.AlignBottom
        Layout.bottomMargin: 2
        implicitWidth: 28
        implicitHeight: 28
        Accessible.name: "New workspace"
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: "New workspace"
        onClicked: strip.appSession.newWorkspace()
        contentItem: Item {
            Icon { anchors.centerIn: parent; shape: "plus"; size: 16; color: addButton.hovered ? Theme.t1 : Theme.t3 }
        }
        background: Rectangle { radius: Theme.radius(6); color: addButton.hovered ? Theme.l1 : "transparent" }
    }
    Item { Layout.fillWidth: true }
}
