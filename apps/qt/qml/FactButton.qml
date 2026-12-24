import QtQuick
import QtQuick.Controls
import app.omp.desktop

// A word one can click in the head of a thread: 4 px around it, a tint under the pointer.
AbstractButton {
    id: button
    property string shape: ""
    property real shapeSize: 14
    property string trailing: ""
    property string tip: ""
    property real gap: 4
    padding: 2
    leftPadding: 4
    rightPadding: 4
    Accessible.name: tip !== "" ? tip : text
    ToolTip.visible: hovered && tip !== ""
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: tip
    contentItem: Row {
        spacing: button.gap
        readonly property color ink: button.hovered && button.enabled ? Theme.t1 : Theme.t2
        Icon { anchors.verticalCenter: parent.verticalCenter; visible: button.shape !== ""; shape: button.shape; size: button.shapeSize; color: parent.ink }
        Label { anchors.verticalCenter: parent.verticalCenter; text: button.text; color: parent.ink; font.pixelSize: Theme.px(12) }
        Icon { anchors.verticalCenter: parent.verticalCenter; visible: button.trailing !== ""; shape: button.trailing; size: 12; color: parent.ink }
    }
    background: Rectangle { radius: Theme.radius(6); color: button.hovered && button.enabled ? Theme.l2 : "transparent" }
}
