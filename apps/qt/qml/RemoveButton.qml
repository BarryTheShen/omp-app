import QtQuick
import QtQuick.Controls

// × on an attachment's chip (the chat's box, a Workbench box): takes it out of the box.
ToolButton {
    id: remove
    property string label: ""
    implicitWidth: 20
    implicitHeight: 20
    Accessible.name: label
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: label
    contentItem: Item {
        Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: remove.hovered ? Theme.t1 : Theme.t3 }
    }
    background: Rectangle { radius: Theme.radius(4); color: remove.hovered ? Theme.l2 : "transparent" }
}
