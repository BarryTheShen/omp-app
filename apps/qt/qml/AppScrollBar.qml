import QtQuick
import QtQuick.Controls

// A scroll bar in the theme: a rounded handle on nothing, there while its list scrolls or is pointed at.
ScrollBar {
    id: bar
    policy: ScrollBar.AsNeeded
    implicitWidth: 8
    implicitHeight: 8
    padding: 1
    background: null
    contentItem: Rectangle {
        implicitWidth: 6
        implicitHeight: 6
        radius: 3
        color: bar.pressed ? Theme.t3 : bar.hovered ? Theme.l4 : Theme.l3
        opacity: bar.size < 1 && (bar.active || bar.policy === ScrollBar.AlwaysOn) ? 1 : 0
        Behavior on opacity { NumberAnimation { duration: 150 } }
    }
}
