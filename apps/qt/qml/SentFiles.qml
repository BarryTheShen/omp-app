import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// The files a sent message names, a chip each (the web's `AttachedFiles`), in a chat and in a thread; a press opens one in
// the viewer, which has Download.
Flow {
    id: sent
    /** `{name, size}` each. */
    property var files: []
    signal opened(string name)
    visible: files.length > 0
    spacing: 6
    Accessible.name: "Attached files"
    Repeater {
        model: sent.files
        delegate: AbstractButton {
            id: chip
            required property var modelData
            width: Math.min(sent.width, implicitWidth)
            height: 28
            leftPadding: 10
            rightPadding: 10
            Accessible.name: "Open " + modelData.name
            Keys.onReturnPressed: clicked()
            Keys.onEnterPressed: clicked()
            onClicked: sent.opened(modelData.name)
            HoverHandler { cursorShape: Qt.PointingHandCursor }
            background: Rectangle {
                radius: Theme.radius(6)
                color: chip.hovered ? Theme.l1 : "transparent"
                border.color: chip.visualFocus ? Theme.accent : Theme.l3
            }
            contentItem: RowLayout {
                spacing: 6
                Icon { shape: "file-text"; size: 14; color: Theme.t3 }
                Label {
                    Layout.fillWidth: true
                    text: chip.modelData.name
                    elide: Text.ElideRight
                    color: Theme.t1
                    font.pixelSize: Theme.px(12)
                }
                Label { text: chip.modelData.size; color: Theme.t3; font.pixelSize: Theme.px(12) }
            }
        }
    }
}
