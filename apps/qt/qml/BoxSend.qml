import QtQuick
import QtQuick.Controls

// The key that sends, at the end of a message box, as the web's (`SendKey`, a 28 px icon button): the accent's fill with an
// arrow, half as strong while there is nothing to send. Beside a reply that runs it is outlined (it steers or queues), and
// with nothing written it stops the reply: a plain button with a filled square.
Button {
    id: send
    property string label: "Send"
    property string tip: label + " (Enter)"
    /** What it does is not a plain send. */
    property bool outlined: false
    property bool stops: false
    /** Something goes on that it waits for: a message on its way over a slow link, or a stop. */
    property bool turning: false
    implicitWidth: 28
    implicitHeight: 28
    opacity: enabled || stops ? 1 : 0.5
    Accessible.name: label
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: tip
    contentItem: Item {
        Icon {
            anchors.centerIn: parent
            visible: !send.turning
            shape: send.stops ? "square-filled" : "arrow-up"
            color: send.stops ? Theme.t1 : send.outlined ? Theme.accentInk : "#ffffff"
        }
        BusyIndicator {
            anchors.centerIn: parent
            visible: send.turning
            running: visible
            width: 16
            height: 16
        }
    }
    background: Rectangle {
        radius: Theme.radius(6)
        color: send.stops ? (send.hovered ? Theme.l2 : Theme.raise)
            : send.outlined ? (send.hovered ? Theme.l1 : "transparent")
            : send.hovered && send.enabled ? Qt.darker(Theme.accentFill, 1.2) : Theme.accentFill
        border.color: send.outlined && !send.stops ? Theme.l2 : "transparent"
    }
}
