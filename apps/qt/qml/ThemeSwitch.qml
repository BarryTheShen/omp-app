import QtQuick
import QtQuick.Controls
import "look.mjs" as Look

// The theme in one click, as the web's `ThemeSwitch`: match the system, light or dark, three icon buttons in a group with
// a border of l2 (its 2 px inside), the chosen one on l2, each named in a tip. In the chat list's foot and in Settings.
Rectangle {
    id: themeSwitch
    implicitWidth: themeRow.implicitWidth + 6
    implicitHeight: 34
    radius: Theme.radius(8)
    color: "transparent"
    border.color: Theme.l2
    Accessible.role: Accessible.Grouping
    Accessible.name: "Theme"
    Row {
        id: themeRow
        anchors.centerIn: parent
        spacing: 2
        Repeater {
            model: [{ mode: "system", label: "Match the system", shape: "monitor" },
                    { mode: "light", label: "Light", shape: "sun" },
                    { mode: "dark", label: "Dark", shape: "moon" }]
            ToolButton {
                id: themeChoice
                required property var modelData
                readonly property bool chosen: Look.modeOf(Look.readLook(session.look)) === modelData.mode
                implicitWidth: 34
                implicitHeight: 28
                Accessible.name: modelData.label
                Accessible.checked: chosen
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: modelData.label
                onClicked: session.changeLook(JSON.stringify(Object.assign({}, Look.readLook(session.look), { themeMode: modelData.mode })))
                contentItem: Item {
                    Icon { anchors.centerIn: parent; shape: themeChoice.modelData.shape; size: 14; color: themeChoice.chosen || themeChoice.hovered ? Theme.t1 : Theme.t3 }
                }
                background: Rectangle { radius: Theme.radius(6); color: themeChoice.chosen ? Theme.l2 : themeChoice.hovered ? Theme.l1 : "transparent" }
            }
        }
    }
}
