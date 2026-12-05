import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "inchat.mjs" as InChat

Item {
    id: track
    Accessible.role: Accessible.StaticText
    Accessible.name: "Roles"
    required property var roles
    required property string current
    property bool shown: false
    readonly property var listing: InChat.roleTrack(roles, current)
    implicitHeight: shown ? row.implicitHeight + 4 : 0
    visible: shown
    function switched() {
        shown = true
        timer.restart()
    }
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
                font.pixelSize: Theme.px(11)
                leftPadding: 8
                rightPadding: 8
                topPadding: 2
                bottomPadding: 2
                background: Rectangle {
                    radius: Theme.radius(5)
                    color: modelData === track.listing.current ? Theme.l2 : "transparent"
                }
            }
        }
    }
}
