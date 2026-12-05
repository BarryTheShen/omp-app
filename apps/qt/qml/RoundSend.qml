import QtQuick
import QtQuick.Controls

// The round send button of a Workbench box (the web's send-horizontal), as the chat's message box has its own.
ToolButton {
    id: send
    property string tip: "Send (Enter)"
    implicitWidth: 30
    implicitHeight: 30
    Accessible.name: tip
    ToolTip.visible: hovered
    ToolTip.text: tip
    contentItem: Item {
        Icon { anchors.centerIn: parent; shape: "send-horizontal"; color: send.enabled ? "#ffffff" : Theme.t3 }
    }
    background: Rectangle { radius: 15; color: send.enabled ? Theme.accentFill : Theme.l2 }
}
