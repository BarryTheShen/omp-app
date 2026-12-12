import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The keys sheet (Ctrl+/), as the web app's (`apps/ui/src/palette/Shortcuts.tsx`): every key this app has, by group in
// two columns, each binding's words and a keycap per alternative. Keys that wait for another part of the app are not
// listed (`keys.mjs` `sheet`). Esc or a click outside closes it.
Popup {
    id: sheet
    objectName: "keys"

    modal: true
    focus: true
    // The web's dialog at `sm:max-w-3xl` (768 px), at most 80 % of the window tall, 16 px inside, × at the top right.
    padding: 16
    width: Math.min(768, (parent ? parent.width : 800) - 32)
    height: Math.min(content.implicitHeight + 2 * padding, (parent ? parent.height : 700) * 0.8)
    x: parent ? Math.round((parent.width - width) / 2) : 0
    y: parent ? Math.round((parent.height - height) / 2) : 0
    background: Rectangle { radius: Theme.radius(12); color: Theme.pop; border.color: Theme.faded(Theme.t1, 0.1) }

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
            spacing: 16
            Label {
                text: "Keys"
                color: Theme.t1
                font.pixelSize: Math.round(16 * Theme.rem)
                font.weight: Font.Medium
            }
            // Made while the sheet shows: its four groups of rows took ~25 ms of every start (round 33's profile).
            Loader {
                Layout.fillWidth: true
                active: sheet.visible
                sourceComponent: KeyList {}
            }
        }
    }
    AppButton {
        parent: sheet.contentItem
        x: sheet.availableWidth - width + 8
        y: -8
        implicitWidth: 28
        variant: "ghost"
        size: "sm"
        shape: "x"
        Accessible.name: "Close"
        onClicked: sheet.close()
    }
}
