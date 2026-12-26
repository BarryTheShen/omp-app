import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// The files a sent message names, a chip each (the web's `AttachedFiles`), in a chat and in a thread; a click saves one to
// this computer (`FileSaver`).
Flow {
    id: sent
    /** `{name, size}` each. */
    property var files: []
    signal wanted(string name)
    visible: files.length > 0
    spacing: 6
    Accessible.name: "Attached files"
    Repeater {
        model: sent.files
        delegate: Rectangle {
            id: chip
            required property var modelData
            width: Math.min(sent.width, chipRow.implicitWidth + 20)
            height: 28
            radius: Theme.radius(6)
            color: over.hovered ? Theme.l1 : "transparent"
            border.color: Theme.l3
            Accessible.role: Accessible.Button
            Accessible.name: "Download " + modelData.name
            ToolTip.visible: over.hovered
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: "Download"
            HoverHandler { id: over; cursorShape: Qt.PointingHandCursor }
            TapHandler { onTapped: sent.wanted(chip.modelData.name) }
            RowLayout {
                id: chipRow
                anchors.fill: parent
                anchors.leftMargin: 10
                anchors.rightMargin: 10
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
