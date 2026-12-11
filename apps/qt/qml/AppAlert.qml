import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// A question before something that cannot be undone, as the web's `AlertDialog` (`components/ui/alert-dialog.tsx`):
// 384 px on the popover surface with 12 px corners and its ring; the title (16 px medium) and the words (13 px, t3)
// 6 px apart in 16 px of room; under them the footer band (l1 at half, a line above, 16 px inside) with Cancel and the
// action at its right. `accepted()` when the action is taken.
Popup {
    id: alert
    property string title: ""
    property string words: ""
    property string action: "OK"
    /** The words of the button that goes back (the web's "Keep editing" where it is not a plain Cancel). */
    property string cancel: "Cancel"
    property bool danger: false
    signal accepted()
    modal: true
    focus: true
    anchors.centerIn: Overlay.overlay
    width: Math.min(384, (parent ? parent.width : 400) - 32)
    padding: 0
    background: Rectangle { radius: Theme.radius(12); color: Theme.pop; border.color: Theme.faded(Theme.t1, 0.1) }
    Overlay.modal: Rectangle { color: "#80000000" }
    contentItem: ColumnLayout {
        spacing: 0
        Accessible.role: Accessible.AlertMessage
        Accessible.name: alert.title
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: 16
            spacing: 6
            Label {
                Layout.fillWidth: true
                text: alert.title
                color: Theme.t1
                font.pixelSize: Math.round(16 * Theme.rem)
                font.weight: Font.Medium
                wrapMode: Text.Wrap
            }
            Label {
                Layout.fillWidth: true
                text: alert.words
                color: Theme.t3
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
        }
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: footer.implicitHeight + 32
            color: Theme.alpha(Theme.l1, 0.5)
            bottomLeftRadius: Theme.radius(12)
            bottomRightRadius: Theme.radius(12)
            Rectangle { width: parent.width; height: 1; color: Theme.l2 }
            RowLayout {
                id: footer
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.rightMargin: 16
                spacing: 8
                AppButton {
                    variant: "outline"
                    text: alert.cancel
                    onClicked: alert.close()
                }
                AppButton {
                    variant: alert.danger ? "destructive" : "default"
                    text: alert.action
                    onClicked: {
                        alert.accepted()
                        alert.close()
                    }
                }
            }
        }
    }
}
