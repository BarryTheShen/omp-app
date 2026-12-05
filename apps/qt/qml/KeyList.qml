import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "keys.mjs" as KeyTable

// Every key this app has, by group in two columns (one when narrow), each binding's words and a keycap per alternative
// (the web's `KeyList` in `palette/Shortcuts.tsx`): the keys sheet's (Ctrl+/) and Settings → App's.
GridLayout {
    id: keyList
    readonly property var groups: KeyTable.sheet()
    columns: width > 520 ? 2 : 1
    readonly property real columnWidth: (width - (columns - 1) * columnSpacing) / columns
    columnSpacing: 32
    rowSpacing: 20
    component KeyCap: Rectangle {
        required property string modelData
        implicitWidth: capText.implicitWidth + 8
        implicitHeight: capText.implicitHeight + 4
        radius: Theme.radius(3)
        color: "transparent"
        border.color: Theme.l2
        Label {
            id: capText
            anchors.centerIn: parent
            text: parent.modelData
            color: Theme.t1
            font.family: Theme.mono
            font.pixelSize: Theme.px(11)
        }
    }
    Repeater {
        model: keyList.groups
        ColumnLayout {
            id: group
            required property var modelData
            Layout.fillWidth: true
            Layout.alignment: Qt.AlignTop
            Layout.preferredWidth: 1
            spacing: 6
            Accessible.role: Accessible.Grouping
            Accessible.name: modelData.group
            Label {
                text: group.modelData.group
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                font.weight: Font.Medium
            }
            Repeater {
                model: group.modelData.rows
                RowLayout {
                    id: binding
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 12
                    Label {
                        Layout.fillWidth: true
                        Layout.alignment: Qt.AlignTop
                        text: binding.modelData.label
                        color: Theme.t2
                        font.pixelSize: Theme.px(13)
                        wrapMode: Text.Wrap
                    }
                    // A keycap per alternative, at the row's right; many or wide ones wrap within half the column, so
                    // they never run over the words (the Windows group's four-way chords).
                    Flow {
                        Layout.alignment: Qt.AlignTop
                        // Half a column, from the list's own width: a group's width is still being laid out here.
                        Layout.preferredWidth: Math.min(natural.implicitWidth, keyList.columnWidth * 0.5)
                        Layout.maximumWidth: keyList.columnWidth * 0.5
                        spacing: 4
                        layoutDirection: Qt.RightToLeft
                        Repeater {
                            model: binding.modelData.caps
                            KeyCap {}
                        }
                    }
                    // The caps' width on one line, for the Flow above (a hidden item takes no room in a layout).
                    Row {
                        id: natural
                        visible: false
                        spacing: 4
                        Repeater {
                            model: binding.modelData.caps
                            KeyCap {}
                        }
                    }
                }
            }
        }
    }
}
