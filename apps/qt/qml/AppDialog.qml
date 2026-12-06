import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// A dialog as the web's (`components/ui/dialog.tsx`): at most 384 px (`wide` for more) on the popover surface, 12 px
// corners and its ring, 16 px inside; the title (16 px medium) and its description (13 px, t3) 8 px apart, then what it
// holds, 16 px under; the footer band (l1 at half, a line above, 16 px inside, its buttons at the right) when it has
// buttons; × at the top right. Its own items go in its body; the footer's in `footer`.
Popup {
    id: dialog
    property string title: ""
    property string description: ""
    property bool closeButton: true
    property real wide: 384
    /** The room between the body and the footer band (a form's `gap-3` makes it 12). */
    property real footerGap: 16
    default property alias body: bodyColumn.data
    property alias footer: footerRow.data
    modal: true
    focus: true
    parent: Overlay.overlay
    anchors.centerIn: Overlay.overlay
    width: Math.min(wide, (parent ? parent.width : 400) - 32)
    padding: 0
    background: Rectangle { radius: Theme.radius(12); color: Theme.pop; border.color: Theme.faded(Theme.t1, 0.1) }
    Overlay.modal: Rectangle { color: "#80000000" }
    contentItem: Item {
        implicitHeight: column.implicitHeight
        Accessible.role: Accessible.Dialog
        Accessible.name: dialog.title
        ColumnLayout {
            id: column
            width: parent.width
            spacing: 0
            ColumnLayout {
                Layout.fillWidth: true
                Layout.margins: 16
                Layout.bottomMargin: footerRow.children.length > 0 ? dialog.footerGap : 16
                spacing: 16
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.rightMargin: dialog.closeButton ? 24 : 0
                    spacing: 8
                    Label {
                        visible: dialog.title !== ""
                        Layout.fillWidth: true
                        text: dialog.title
                        color: Theme.t1
                        font.pixelSize: Math.round(16 * Theme.rem)
                        font.weight: Font.Medium
                        wrapMode: Text.Wrap
                        Accessible.role: Accessible.Heading
                    }
                    Label {
                        visible: dialog.description !== ""
                        Layout.fillWidth: true
                        text: dialog.description
                        color: Theme.t3
                        font.pixelSize: Theme.body
                        wrapMode: Text.Wrap
                    }
                }
                ColumnLayout {
                    id: bodyColumn
                    Layout.fillWidth: true
                    spacing: 12
                }
            }
            Rectangle {
                visible: footerRow.children.length > 0
                Layout.fillWidth: true
                implicitHeight: footerRow.implicitHeight + 32
                color: Theme.alpha(Theme.l1, 0.5)
                bottomLeftRadius: Theme.radius(12)
                bottomRightRadius: Theme.radius(12)
                Rectangle { width: parent.width; height: 1; color: Theme.l2 }
                RowLayout {
                    id: footerRow
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.rightMargin: 16
                    spacing: 8
                }
            }
        }
        AppButton {
            visible: dialog.closeButton
            anchors.top: parent.top
            anchors.right: parent.right
            anchors.margins: 8
            implicitWidth: 28
            variant: "ghost"
            size: "sm"
            shape: "x"
            Accessible.name: "Close"
            onClicked: dialog.close()
        }
    }
}
