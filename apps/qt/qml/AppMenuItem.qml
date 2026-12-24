import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// An item of an `AppMenu`, as the web's `DropdownMenuItem`: its 16 px icon and words 6 px apart, 6 by 4 inside, 13 px
// text; the pointed-at one on l1, a destructive one in the bad colour on its tint. A `checkable` one keeps room at its
// right for its check, there while it is `checked` (the web's checkbox and radio items).
MenuItem {
    id: item
    /** The web's icon (`Icon.qml`), or none. */
    property string shape: ""
    property bool danger: false
    property real shapeSize: 16
    implicitHeight: 26
    leftPadding: 6
    rightPadding: checkable ? 32 : 6
    topPadding: 4
    bottomPadding: 4
    opacity: enabled ? 1 : 0.5
    indicator: Icon {
        visible: item.checkable && item.checked
        x: item.width - width - 8
        y: (item.height - height) / 2
        shape: "check"
        size: 16
        color: Theme.t1
    }
    contentItem: RowLayout {
        spacing: 6
        Icon { visible: item.shape !== ""; shape: item.shape; size: item.shapeSize; color: item.danger ? Theme.bad : Theme.t1 }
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
