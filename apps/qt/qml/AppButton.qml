import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// A button as the web app's (`components/ui/button.tsx`): `variant` "default" (the accent fill, white words), "outline"
// (a border of the input line on its 30 % tint), "ghost" (words alone until pointed at), "secondary", or "destructive"
// (the bad colour's ink on its 10 % tint); `size` "default" (32 px, 10 px aside), "sm" (28 px, 0.8rem type) or "xs"
// (24 px, 12 px type). 13 px medium words, 8 px corners, an icon before them (`shape`).
Button {
    id: button
    property string variant: "default"
    property string size: "default"
    property string shape: ""
    readonly property color ink: variant === "default" ? "#ffffff" : variant === "destructive" ? Theme.bad
        : variant === "ghost" && !hovered ? Theme.t2 : Theme.t1
    implicitHeight: size === "xs" ? 24 : size === "sm" ? 28 : 32
    leftPadding: size === "xs" ? 8 : 10
    rightPadding: size === "xs" ? 8 : 10
    opacity: enabled ? 1 : 0.5
    Accessible.name: text
    contentItem: RowLayout {
        spacing: button.size === "default" ? 6 : 4
        Icon {
            visible: button.shape !== ""
            shape: button.shape
            size: button.size === "xs" ? 12 : button.size === "sm" ? 14 : 16
            color: button.ink
        }
        Label {
            visible: button.text !== ""
            text: button.text
            color: button.ink
            font.pixelSize: button.size === "xs" ? Theme.small : button.size === "sm" ? Math.round(12.8 * Theme.rem) : Theme.body
            font.weight: Font.Medium
            horizontalAlignment: Text.AlignHCenter
        }
    }
    background: Rectangle {
        radius: Theme.radius(button.size === "default" ? 8 : 7)
        color: button.variant === "default" ? (button.hovered ? Theme.faded(Theme.accentFill, 0.8) : Theme.accentFill)
             : button.variant === "destructive" ? Theme.faded(Theme.badBase, button.hovered ? 0.2 : 0.1)
             : button.variant === "outline" ? Theme.alpha(Theme.l3, button.hovered ? 0.5 : 0.3)
             : button.variant === "secondary" ? (button.hovered ? Theme.l2 : Theme.l1)
             : button.hovered || button.down ? Theme.alpha(Theme.l1, 0.5) : "transparent"
        border.color: button.variant === "outline" ? Theme.l3 : "transparent"
    }
}
