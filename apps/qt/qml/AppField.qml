import QtQuick
import QtQuick.Controls

// A text field as the web's (`components/ui/input.tsx`): 32 px, 8 px corners, a border of the input line (the accent's
// while it has the keys) on its 30 % tint in the dark, 10 px aside, 13 px text.
TextField {
    id: field
    /** The button Enter presses, as in a form on the web; none: the field does what Enter does, if anything. */
    property var enters: null
    onAccepted: if (enters !== null && enters.enabled) enters.clicked()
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
        radius: Theme.radius(8)
        color: Theme.dark ? Theme.alpha(Theme.l3, 0.3) : "transparent"
        border.width: field.activeFocus ? 2 : 1
        border.color: field.activeFocus ? Theme.faded(Theme.accent, 0.6) : Theme.over(color, Theme.l3)
    }
}
