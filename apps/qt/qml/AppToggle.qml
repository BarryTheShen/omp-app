import QtQuick
import QtQuick.Controls
import app.omp.desktop

// One choice of a few that stand beside each other, 8 px apart (the web's `ToggleGroupItem` at `h-6 px-2 text-xs`): 24 px,
// 12 px medium words, the picked one on a 7 % fill of the text.
ToolButton {
    id: toggle
    property bool picked: false
    implicitHeight: 24
    leftPadding: 8
    rightPadding: 8
    topPadding: 0
    bottomPadding: 0
    opacity: enabled ? 1 : 0.5
    Accessible.checked: picked
    contentItem: Label {
        text: toggle.text
        color: Theme.t1
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        verticalAlignment: Text.AlignVCenter
    }
    background: Rectangle {
        radius: Theme.radius(6)
        color: toggle.picked ? Theme.faded(Theme.t1, 0.07) : toggle.hovered ? Theme.faded(Theme.t1, 0.04) : "transparent"
    }
}
