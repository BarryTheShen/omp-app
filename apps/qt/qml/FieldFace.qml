import QtQuick
import app.omp.desktop

// What a field is drawn on (`components/ui/input.tsx`): 8 px corners and a line of the input's; while it has the keys, the
// accent's line and a ring of 3 px around it.
Rectangle {
    id: face
    property bool keyed: false
    property color line: Theme.l3
    radius: Theme.radius(8)
    color: Theme.dark ? Theme.alpha(Theme.l3, 0.3) : "transparent"
    border.color: keyed ? Theme.accent : Theme.over(color, line)
    Rectangle {
        visible: face.keyed
        anchors.fill: parent
        anchors.margins: -3
        radius: face.radius + 3
        color: "transparent"
        border.width: 3
        border.color: Theme.faded(Theme.accent, 0.5)
    }
}
