import QtQuick
import app.omp.desktop

// One of a few, side by side in one frame (the web's `ToggleGroup` in `rounded-lg border border-l2 p-0.5`): 12 px medium
// words in t3, the picked one's in t1 on l2.
Rectangle {
    id: group
    /** What there is to pick: `{ id, label }`. */
    property var choices: []
    property string current: ""
    /** How high one is. */
    property int tall: 24
    /** The room at each side of its words. */
    property int aside: 8
    signal picked(string id)
    implicitWidth: row.implicitWidth + 6
    implicitHeight: tall + 6
    radius: Theme.radius(aside > 8 ? 6 : 8)
    color: "transparent"
    border.color: Theme.l2
    Accessible.role: Accessible.Grouping
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 2
        Repeater {
            model: group.choices
            PanelButton {
                required property var modelData
                tiny: true
                choice: true
                implicitHeight: group.tall
                leftPadding: group.aside
                pressedLook: group.current === modelData.id
                text: modelData.label
                onClicked: group.picked(modelData.id)
            }
        }
    }
}
