import QtQuick
import QtQuick.Controls

// The arrow at the end of a chat's row, which unfolds its helpers under it (the web's `HelpersArrow`).
AbstractButton {
    id: arrow
    objectName: "helpers"
    /** "3 helpers, 2 working". */
    property string said: ""
    property bool open: false
    implicitWidth: 24
    implicitHeight: 24
    focusPolicy: Qt.NoFocus
    Accessible.name: said
    Accessible.checkable: true
    Accessible.checked: open
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: said
    contentItem: Item {
        Icon {
            anchors.centerIn: parent
            shape: "chevron-right"
            size: 14
            rotation: arrow.open ? 90 : 0
            color: arrow.hovered ? Theme.t1 : Theme.t3
        }
    }
    background: Rectangle { radius: Theme.radius(4); color: arrow.hovered ? Theme.l2 : "transparent" }
}
