import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// One of the side panel's buttons along the window's right edge (`PanelRail.tsx`): pressed while its panel shows; a
// click shows that panel, or hides it when it shows already.
ToolButton {
    id: button
    /** The panel's name, as the window's `panel` holds it. */
    required property string panelName
    required property string title
    required property string glyph
    /** The window's panel shown now. */
    required property string shown
    signal toggle(string name)

    readonly property bool pressedNow: shown === panelName
    Layout.alignment: Qt.AlignHCenter
    implicitWidth: 32
    implicitHeight: 32
    focusPolicy: Qt.TabFocus
    Accessible.name: title
    Accessible.checked: pressedNow
    ToolTip.visible: hovered
    ToolTip.text: title + "  Ctrl+Alt+B shows or hides the panel"
    onClicked: toggle(panelName)
    contentItem: Label {
        text: button.glyph
        color: button.pressedNow || button.hovered ? Theme.t1 : Theme.t3
        font.pixelSize: Theme.px(16)
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
    }
    background: Rectangle {
        radius: Theme.radius(8)
        color: button.pressedNow ? Theme.l2 : button.hovered ? Theme.l1 : "transparent"
    }
}
