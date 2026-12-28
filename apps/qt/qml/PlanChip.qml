import QtQuick
import QtQuick.Controls
import app.omp.desktop

// omp's plan mode in the message box, as the web app's on a computer (`plan/PlanChip.tsx`): shown only while it is on,
// pressed, so it can be seen and turned off; Alt+Shift+P turns it on or off. Shown only where omp offers plan mode.
ToolButton {
    id: chip
    objectName: "plan"
    required property var session
    /** A box short of room (below 22rem, as the web's): the map only. */
    property bool compact: false
    readonly property var status: {
        try {
            return session.plan === "" ? null : JSON.parse(session.plan)
        } catch (error) {
            return null
        }
    }
    visible: status !== null && status.available === true && status.enabled === true
    implicitHeight: 28
    leftPadding: 8
    rightPadding: 8
    Accessible.name: "Plan"
    Accessible.checked: true
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: "Plan mode is on: the chat plans and changes nothing until you approve.  Alt+Shift+P"
    contentItem: Row {
        spacing: 6
        Icon { anchors.verticalCenter: parent.verticalCenter; shape: "map"; size: 14 }
        Label {
            visible: !chip.compact
            anchors.verticalCenter: parent.verticalCenter
            text: "Plan"
            color: Theme.t1
            font.pixelSize: Theme.px(12)
        }
    }
    background: Rectangle { radius: Theme.radius(6); color: chip.hovered ? Theme.l3 : Theme.l2 }
    onClicked: session.setPlanMode(false)
}
