import QtQuick
import QtQuick.Controls

// The round ↑ that sends a box, as the chat's message box has it.
ToolButton {
    id: send
    property string tip: "Send (Enter)"
    implicitWidth: 30
    implicitHeight: 30
    Accessible.name: tip
    ToolTip.visible: hovered
    ToolTip.text: tip
    contentItem: Label {
        text: "↑"
        color: send.enabled ? "#ffffff" : Theme.t3
        font.pixelSize: Theme.px(15)
        font.weight: Font.DemiBold
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
    }
    background: Rectangle { radius: 15; color: send.enabled ? Theme.accentFill : Theme.l2 }
}
