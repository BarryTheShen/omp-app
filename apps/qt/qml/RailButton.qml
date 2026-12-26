import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// One of the side panel's buttons along the window's right edge (`PanelRail.tsx`), with the web's icon: pressed while its
// panel shows; a click shows that panel, or hides it when it shows already.
ToolButton {
    id: button
    /** The panel's name, as the window's `panel` holds it. */
    required property string panelName
    required property string title
    /** The web's icon for the panel (`Icon.qml`). Not `icon`: a button has that already. */
    required property string iconName
    /** The window's panel shown now. */
    required property string shown
    signal toggle(string name)

    readonly property bool pressedNow: shown === panelName
    readonly property string tipSide: "left"
    Layout.alignment: Qt.AlignHCenter
    // The web's `icon-sm` ghost button: 28 px, 6 px corners.
    implicitWidth: 28
    implicitHeight: 28
    focusPolicy: Qt.TabFocus
    Accessible.name: title
    Accessible.checked: pressedNow
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: title + " · Ctrl+Alt+B shows or hides the panel"
    onClicked: toggle(panelName)
    contentItem: Item {
        Icon {
            anchors.centerIn: parent
            shape: button.iconName
            color: button.pressedNow || button.hovered ? Theme.t1 : Theme.t3
        }
    }
    background: Rectangle {
        radius: Theme.radius(6)
        color: button.pressedNow ? Theme.l2 : button.hovered ? Theme.l1 : "transparent"
    }
}
