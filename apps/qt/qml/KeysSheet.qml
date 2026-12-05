import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The keys sheet (Ctrl+/), as the web app's (`apps/ui/src/palette/Shortcuts.tsx`): every key this app has, by group in
// two columns, each binding's words and a keycap per alternative. Keys that wait for another part of the app are not
// listed (`keys.mjs` `sheet`). Esc or a click outside closes it.
Popup {
    id: sheet

    modal: true
    focus: true
    padding: 20
    width: Math.min(760, (parent ? parent.width : 800) - 48)
    height: Math.min(content.implicitHeight + 2 * padding, (parent ? parent.height : 700) * 0.8)
    x: parent ? (parent.width - width) / 2 : 0
    y: parent ? (parent.height - height) / 2 : 0
    background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }

    // A popup is no Item, so its content carries the dialog's role and name.
    Flickable {
        anchors.fill: parent
        Accessible.role: Accessible.Dialog
        Accessible.name: "Keys"
        contentHeight: content.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: 8 }
        ColumnLayout {
            id: content
            width: parent.width
            spacing: 14
            Label {
                text: "Keys"
                color: Theme.t1
                font.pixelSize: Theme.title
                font.weight: Font.DemiBold
            }
            KeyList {
                Layout.fillWidth: true
            }
        }
    }
}
