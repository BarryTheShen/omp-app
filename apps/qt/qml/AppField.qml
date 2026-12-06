import QtQuick
import QtQuick.Controls

// A text field as the web's plain inputs: 32 px, 6 px corners, a border of l2 (the ring's accent while it has focus), no
// fill, 10 px aside, 13 px text.
TextField {
    id: field
    implicitHeight: 32
    leftPadding: 10
    rightPadding: 10
    topPadding: 0
    bottomPadding: 0
    verticalAlignment: TextInput.AlignVCenter
    color: Theme.t1
    placeholderTextColor: Theme.t3
    selectionColor: Theme.accentFill
    selectedTextColor: "#ffffff"
    selectByMouse: true
    font.pixelSize: Theme.body
    background: Rectangle {
        radius: Theme.radius(6)
        color: "transparent"
        border.width: field.activeFocus ? 2 : 1
        border.color: field.activeFocus ? Theme.faded(Theme.accent, 0.6) : Theme.l2
    }
}
