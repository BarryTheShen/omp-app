import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A small button of the side panels, as the web's `Button size="sm"` (28 px, 0.8rem medium words): words alone until
// pointed at, or `outlined`, `raised` (its secondary), `primary` (its default, the panel's main action) or `danger`
// (its destructive). `tiny` is its `xs`. A `choice` is one of a few that stand together (`ToggleGroupItem`): quiet
// until it is the one chosen (`pressedLook`).
ToolButton {
    id: button
    property string tip: ""
    property bool outlined: false
    property bool raised: false
    property bool primary: false
    property bool danger: false
    property bool tiny: false
    property bool choice: false
    /** Workbench's Open and Closed (`TabButton`): a choice in plain 13 px words, 26 px high. */
    property bool tab: false
    /** The one chosen, or a menu's button while its menu is open. */
    property bool pressedLook: false
    /** The words' colour until pointed at, where the web's button has one of its own. */
    property color words: choice || tab ? Theme.t3 : Theme.t1
    /** An icon before the text (`Icon.qml`), and how far it is turned (a chevron turned down while open). */
    property string shape: ""
    property real shapeTurn: 0
    /** An icon after the text: a menu's chevron, a removal's x. */
    property string trailing: ""
    implicitHeight: tiny ? 24 : tab ? 26 : 28
    // The web's paddings; a button's border takes a pixel more on each side, drawn or not (a choice has none).
    leftPadding: (tiny ? 8 : 10) + (choice || tab ? 0 : 1)
    rightPadding: leftPadding
    // Its words stand in the middle of its height; an icon given as its content keeps its own room.
    topPadding: text === "" && shape === "" ? 6 : 0
    bottomPadding: topPadding
    font.pixelSize: Math.round(tab ? Theme.body : tiny ? Theme.small : Theme.control)
    font.letterSpacing: Theme.tight(tab ? Theme.body : tiny ? Theme.small : Theme.control)
    font.weight: tab ? Font.Normal : Font.Medium
    Accessible.name: tip !== "" ? tip : text
    ToolTip.visible: hovered && tip !== "" && tip !== text
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: tip
    contentItem: RowLayout {
        spacing: 4
        readonly property color ink: button.primary ? "#ffffff" : button.danger ? Theme.bad
            : button.hovered || button.pressedLook ? Theme.t1 : button.words
        opacity: button.enabled ? 1 : 0.5
        Icon { visible: button.shape !== ""; shape: button.shape; size: button.tiny ? 12 : 14; rotation: button.shapeTurn; color: parent.ink }
        Label {
            Layout.fillWidth: true
            visible: button.text !== ""
            text: button.text
            color: parent.ink
            font.pixelSize: button.font.pixelSize
            font.letterSpacing: button.font.letterSpacing
            font.weight: button.font.weight
            elide: Text.ElideRight
        }
        Icon { visible: button.trailing !== ""; shape: button.trailing; size: 12; color: parent.ink }
    }
    background: Rectangle {
        radius: Theme.radius(button.tiny ? 6 : 7)
        color: button.primary ? Theme.faded(Theme.accentFill, button.hovered || button.down ? 0.8 : 1)
             : button.danger ? Theme.faded(Theme.badBase, button.hovered || button.down ? 0.2 : 0.1)
             : button.raised ? (button.hovered || button.down ? Qt.tint(Theme.raise, Theme.alpha(Theme.t1, 0.05)) : Theme.raise)
             : button.pressedLook ? Theme.l2
             : button.outlined ? Theme.alpha(Theme.l3, button.hovered || button.down ? 0.5 : 0.3)
             : button.hovered || button.down ? Theme.alpha(Theme.l1, 0.5) : "transparent"
        opacity: button.enabled ? 1 : 0.5
        border.color: button.visualFocus ? Theme.accent : button.outlined ? Theme.l3 : "transparent"
    }
}
