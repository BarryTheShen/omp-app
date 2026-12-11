import QtQuick
import QtQuick.Controls

// A choice of a group as the web's (`components/ui/radio-group.tsx`): an 18 px ring, the accent's when chosen, with its
// 8 px dot; the words beside it; a row 44 px high, so a finger finds it.
RadioButton {
    id: radio
    implicitHeight: 44
    leftPadding: 26
    font.pixelSize: Theme.body
    contentItem: Label {
        text: radio.text
        color: Theme.t1
        font.pixelSize: Theme.body
        verticalAlignment: Text.AlignVCenter
        wrapMode: Text.Wrap
    }
    indicator: Item {
        implicitWidth: 18
        implicitHeight: 18
        x: 0
        y: (radio.height - height) / 2
        Rectangle {
            anchors.fill: parent
            radius: width / 2
            color: "transparent"
            border.width: 1
            border.color: radio.checked || radio.visualFocus ? Theme.accent : Theme.l3
        }
        Rectangle {
            visible: radio.checked
            anchors.centerIn: parent
            width: 8
            height: 8
            radius: 4
            color: Theme.accent
        }
    }
}
