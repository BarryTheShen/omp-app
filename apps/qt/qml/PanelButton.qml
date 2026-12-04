import QtQuick
import QtQuick.Controls

// A small text button of the side panels, as the web app's ghost, outline and default buttons (`size="sm"`).
ToolButton {
    id: button
    property string tip: ""
    property bool outlined: false
    property bool pressedLook: false
    /** The web's default (filled) button: the panel's main action. */
    property bool primary: false
    implicitHeight: 28
    leftPadding: 8
    rightPadding: 8
    font.pixelSize: Theme.px(12)
    Accessible.name: tip !== "" ? tip : text
    ToolTip.visible: hovered && tip !== "" && tip !== text
    ToolTip.text: tip
    contentItem: Label {
        text: button.text
        color: button.primary ? "#ffffff" : button.hovered || button.pressedLook ? Theme.t1 : Theme.t2
        font.pixelSize: button.font.pixelSize
        font.weight: button.pressedLook || button.primary ? Font.Medium : Font.Normal
        verticalAlignment: Text.AlignVCenter
        opacity: button.enabled ? 1 : 0.5
        elide: Text.ElideRight
    }
    background: Rectangle {
        radius: Theme.radius(6)
        color: button.primary ? (button.down ? Qt.darker(Theme.accentFill, 1.15) : Theme.accentFill)
             : button.pressedLook ? Theme.l2 : button.hovered ? Theme.l1 : "transparent"
        border.color: button.outlined ? Theme.l3 : "transparent"
    }
}
