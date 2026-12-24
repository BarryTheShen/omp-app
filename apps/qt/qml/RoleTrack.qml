import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "inchat.mjs" as InChat

// After Ctrl+P: omp's roles in their order, the chat's filled, for a moment over the message box (the web's `RoleTrack`).
// Nothing else shows it: opening another chat, whose role is another, is no switch.
Item {
    id: track
    Accessible.role: Accessible.StaticText
    Accessible.name: "Roles"
    required property var roles
    required property string current
    property bool shown: false
    readonly property var listing: InChat.roleTrack(roles, current)
    implicitHeight: row.implicitHeight
    visible: shown
    function show() {
        shown = true
        timer.restart()
    }
    onCurrentChanged: if (shown) timer.restart()
    Timer { id: timer; interval: 2200; onTriggered: track.shown = false }
    RowLayout {
        id: row
        anchors.left: parent.left
        anchors.right: parent.right
        spacing: 4
        Repeater {
            model: track.listing.order
            delegate: Label {
                required property var modelData
                text: modelData
                color: modelData === track.listing.current ? Theme.t1 : Theme.t3
                font.pixelSize: Theme.small
                leftPadding: 8
                rightPadding: 8
                topPadding: 2
                bottomPadding: 2
                background: Rectangle {
                    radius: Theme.radius(6)
                    color: modelData === track.listing.current ? Theme.l2 : "transparent"
                }
            }
        }
    }
}
