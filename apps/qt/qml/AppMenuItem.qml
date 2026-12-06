import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// An item of an `AppMenu`, as the web's `DropdownMenuItem`: its 16 px icon and words 6 px apart, 6 by 4 inside, 13 px
// text; the pointed-at one on l1, a destructive one in the bad colour on its tint.
MenuItem {
    id: item
    /** The web's icon (`Icon.qml`), or none. */
    property string shape: ""
    property bool danger: false
    implicitHeight: 26
    leftPadding: 6
    rightPadding: 6
    topPadding: 4
    bottomPadding: 4
    opacity: enabled ? 1 : 0.5
    contentItem: RowLayout {
        spacing: 6
        Icon { visible: item.shape !== ""; shape: item.shape; size: 16; color: item.danger ? Theme.bad : Theme.t1 }
        Label {
            Layout.fillWidth: true
            text: item.text
            color: item.danger ? Theme.bad : Theme.t1
            font.pixelSize: Theme.body
            elide: Text.ElideRight
        }
    }
    background: Rectangle {
        radius: Theme.radius(6)
        color: !item.highlighted ? "transparent" : item.danger ? Theme.faded(Theme.badBase, 0.2) : Theme.l1
    }
}
