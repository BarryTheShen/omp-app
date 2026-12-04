import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "keys.mjs" as KeyTable

// The keys sheet (Ctrl+/), as the web app's (`apps/ui/src/palette/Shortcuts.tsx`): every key this app has, by group in
// two columns, each binding's words and a keycap per alternative. Keys that wait for another part of the app are not
// listed (`keys.mjs` `sheet`). Esc or a click outside closes it.
Popup {
    id: sheet
    readonly property var groups: KeyTable.sheet()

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
            GridLayout {
                Layout.fillWidth: true
                columns: sheet.width > 560 ? 2 : 1
                columnSpacing: 32
                rowSpacing: 20
                Repeater {
                    model: sheet.groups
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
                                // A keycap per alternative, at the row's right.
                                RowLayout {
                                    Layout.alignment: Qt.AlignTop
                                    spacing: 4
                                    Repeater {
                                        model: binding.modelData.caps
                                        Rectangle {
                                            required property string modelData
                                            implicitWidth: cap.implicitWidth + 8
                                            implicitHeight: cap.implicitHeight + 4
                                            radius: Theme.radius(3)
                                            color: "transparent"
                                            border.color: Theme.l2
                                            Label {
                                                id: cap
                                                anchors.centerIn: parent
                                                text: parent.modelData
                                                color: Theme.t1
                                                font.family: Theme.mono
                                                font.pixelSize: Theme.px(11)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
