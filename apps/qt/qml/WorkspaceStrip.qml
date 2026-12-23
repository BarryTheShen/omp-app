import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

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
    readonly property var tabs: {
        try { return JSON.parse(appSession.workspaces || "[]") } catch (error) { return [] }
    }
    readonly property int count: tabs.length
    /** The window shows its workspaces here while the chat list is hidden (the list holds them while it shows). */
    property bool shown: true
    visible: shown && count > 0
    spacing: 4
    Accessible.role: Accessible.PageTabList
    Accessible.name: "Workspaces"

    /** Its name, else its first chat's title, as the list's rows say it (`workspaceItems` in `main.qml`). */
    function labelOf(tab) {
        if (tab.title || tab.firstTitle) return tab.title || tab.firstTitle
        if (tab.active && openTitle !== "") return openTitle
        const chat = tab.firstThreadId ? chats.find((each) => each.id === tab.firstThreadId) : undefined
        return chat !== undefined && chat.title ? chat.title : "New workspace"
    }

    Repeater {
        model: strip.tabs
        delegate: Rectangle {
            id: tabItem
            required property var modelData
            readonly property string label: strip.labelOf(modelData)
            Layout.preferredWidth: Math.min(200, tabRow.implicitWidth + 16)
            implicitHeight: 28
            radius: Theme.radius(6)
            color: modelData.active ? Theme.l2 : tabHover.hovered ? Theme.l1 : "transparent"
            border.color: modelData.active ? Theme.l3 : "transparent"
            Accessible.role: Accessible.PageTab
            Accessible.name: label
            HoverHandler { id: tabHover }
            TapHandler { onTapped: strip.appSession.activateWorkspace(tabItem.modelData.id) }
            RowLayout {
                id: tabRow
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 4
                spacing: 4
                Label {
                    Layout.fillWidth: true
                    text: tabItem.label
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: tabItem.modelData.active ? Theme.t1 : Theme.t2
                    font.pixelSize: Theme.px(13)
                }
                ToolButton {
                    id: closeButton
                    implicitWidth: 18
                    implicitHeight: 18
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
    ToolButton {
        id: addButton
        objectName: "new-workspace"
        implicitWidth: 24
        implicitHeight: 24
        Accessible.name: "New workspace"
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: "New workspace"
        onClicked: strip.appSession.newWorkspace()
        contentItem: Item {
            Icon { anchors.centerIn: parent; shape: "plus"; size: 14; color: addButton.hovered ? Theme.t1 : Theme.t3 }
        }
        background: Rectangle { radius: Theme.radius(4); color: addButton.hovered ? Theme.l1 : "transparent" }
    }
    Item { Layout.fillWidth: true }
}
