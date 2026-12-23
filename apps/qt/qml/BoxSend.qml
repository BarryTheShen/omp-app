import QtQuick
import QtQuick.Controls

// The send button of a Workbench box, as the web's (`Button size="icon-sm"`): the accent's fill, half as strong while
// there is nothing to send.
ToolButton {
    id: send
    property string tip: "Send (Enter)"
    implicitWidth: 28
    implicitHeight: 28
    opacity: enabled ? 1 : 0.5
    Accessible.name: tip
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: tip
    contentItem: Item {
        Icon { anchors.centerIn: parent; shape: "send-horizontal"; color: "#ffffff" }
    }
    background: Rectangle { radius: Theme.radius(7); color: Theme.faded(Theme.accentFill, send.hovered || send.down ? 0.8 : 1) }
}
