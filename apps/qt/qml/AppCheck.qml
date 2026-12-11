import QtQuick
import QtQuick.Controls

// A tick box as the web's (`components/ui/checkbox.tsx`): 14 px, 4 px corners, the accent's fill and a white tick when
// ticked, the input line's border when not; the words beside it; a row 44 px high, so a finger finds it.
CheckBox {
    id: box
    implicitHeight: 44
    leftPadding: 22
    font.pixelSize: Theme.body
    contentItem: Label {
        text: box.text
        color: Theme.t1
        font.pixelSize: Theme.body
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
    }
    indicator: Rectangle {
        x: 0
        y: (box.height - height) / 2
        implicitWidth: 14
        implicitHeight: 14
        radius: Theme.radius(4)
        color: box.checked ? Theme.accentFill : "transparent"
        border.color: box.checked ? Theme.accentFill : box.visualFocus ? Theme.accent : Theme.l3
        Icon { anchors.centerIn: parent; visible: box.checked; shape: "check"; size: 12; color: "#ffffff" }
    }
}
