import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A button as the web app's (`components/ui/button.tsx`): `variant` "default" (the accent fill, white words), "outline"
// (a border of the input line on its 30 % tint), "ghost" (words alone until pointed at; `words` where the web's has a
// colour of its own), "secondary" (the raised surface), "destructive" (the bad colour's ink on its 10 % tint) or "link"
// (words alone in the accent, or in `words`, underlined when pointed at, no room aside); `size` "default" (32 px, 10 px aside), "sm" (28 px, 0.8rem type) or "xs"
// (24 px, 12 px type). 13 px medium words, 8 px corners, an icon before them (`shape`).
Button {
    id: button
    property string variant: "default"
    property string size: "default"
    property string shape: ""
    /** How far the icon is turned: a chevron turned down while what it opens is open. */
    property real shapeTurn: 0
    /** The icon's size, the web's for each size of button; alone in a small one it is the larger. */
    property int iconSize: size === "xs" ? 12 : size === "sm" && text !== "" ? 14 : 16
    property int weight: Font.Medium
    readonly property bool link: variant === "link"
    property color words: link ? Theme.accentInk : Theme.t1
    readonly property color ink: variant === "default" ? "#ffffff" : variant === "destructive" ? Theme.bad
        : link || (variant === "ghost" && !hovered) ? words : Theme.t1
    implicitHeight: size === "xs" ? 24 : size === "sm" ? 28 : 32
    // The web's paddings and its border's pixel, which a button has whether it is drawn or not.
    leftPadding: link ? 0 : size === "xs" ? 9 : 11
    rightPadding: leftPadding
    opacity: enabled ? 1 : 0.5
    Accessible.name: text
    // In the middle of a button wider than its words.
    contentItem: Item {
        implicitWidth: row.implicitWidth
        implicitHeight: row.implicitHeight
        RowLayout {
            id: row
            anchors.centerIn: parent
            spacing: button.size === "default" ? 6 : 4
            Icon {
                visible: button.shape !== ""
                shape: button.shape
                size: button.iconSize
                rotation: button.shapeTurn
                color: button.ink
            }
            Label {
                visible: button.text !== ""
                text: button.text
                color: button.ink
                font.pixelSize: Math.round(button.size === "xs" ? Theme.small : button.size === "sm" ? Theme.control : Theme.body)
                font.letterSpacing: Theme.tight(button.size === "xs" ? Theme.small : button.size === "sm" ? Theme.control : Theme.body)
                font.weight: button.weight
                font.underline: button.link && button.hovered
            }
        }
    }
    HoverHandler { enabled: button.link; cursorShape: Qt.PointingHandCursor }
    background: Rectangle {
        radius: Theme.radius(button.size === "default" ? 8 : 7)
        color: button.variant === "default" ? (button.hovered ? Theme.faded(Theme.accentFill, 0.8) : Theme.accentFill)
             : button.variant === "destructive" ? Theme.faded(Theme.badBase, button.hovered ? 0.2 : 0.1)
             : button.variant === "outline" ? Theme.alpha(Theme.l3, button.hovered ? 0.5 : 0.3)
             : button.variant === "secondary" ? (button.hovered ? Qt.tint(Theme.raise, Theme.alpha(Theme.t1, 0.05)) : Theme.raise)
             : !button.link && (button.hovered || button.down) ? Theme.alpha(Theme.l1, 0.5) : "transparent"
        border.color: button.variant === "outline" ? Theme.l3 : "transparent"
    }
}
