import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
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
        implicitWidth: capText.implicitWidth + 10
        implicitHeight: capText.implicitHeight + 2
        radius: 4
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
            // The web's 6 px, and the part of a pixel each line of words has over a whole one there (18.2 px).
            spacing: 6.2
            Accessible.role: Accessible.Grouping
            Accessible.name: modelData.group
            Label {
                text: group.modelData.group
                color: Theme.t3
                font.pixelSize: Theme.small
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
                    // A keycap per alternative, at the row's right, in the web's order: the line fills left to right
                    // and wraps within 55 % of the column, each line flush right (the web's `flex-wrap justify-end`), so
                    // many or wide ones never run over the words (the Windows group's four-way chords).
                    ColumnLayout {
                        Layout.alignment: Qt.AlignTop
                        Layout.maximumWidth: keyList.columnWidth * 0.55
                        // Caps on more than one line take all of it, as a wrapping flex box does.
                        Layout.minimumWidth: lines.length > 1 ? keyList.columnWidth * 0.55 : implicitWidth
                        spacing: 4
                        // The caps' indices on each line, from their widths on one line (`natural`). As text, so that a
                        // width that changes no line leaves the caps standing.
                        readonly property var lines: JSON.parse(linesText)
                        readonly property string linesText: {
                            const most = keyList.columnWidth * 0.55
                            // Built between frames, the caps come one by one: each is waited for.
                            if (natural.built < naturalCaps.count) return "[]"
                            const out = []
                            let line = []
                            let used = 0
                            for (let i = 0; i < naturalCaps.count; i++) {
                                const cap = naturalCaps.itemAt(i)
                                const width = cap.implicitWidth
                                if (line.length > 0 && used + 4 + width > most) {
                                    out.push(line)
                                    line = []
                                    used = 0
                                }
                                used += (line.length > 0 ? 4 : 0) + width
                                line.push(i)
                            }
                            if (line.length > 0) out.push(line)
                            return JSON.stringify(out)
                        }
                        Repeater {
                            model: parent.lines
                            Row {
                                required property var modelData
                                Layout.alignment: Qt.AlignRight
                                spacing: 4
                                Repeater {
                                    model: parent.modelData.map((at) => binding.modelData.caps[at])
                                    KeyCap {}
                                }
                            }
                        }
                    }
                    // The caps' widths on one line, for the lines above (a hidden item takes no room in a layout).
                    Row {
                        id: natural
                        visible: false
                        spacing: 4
                        property int built: 0
                        Repeater {
                            id: naturalCaps
                            onItemAdded: natural.built += 1
                            onItemRemoved: natural.built -= 1
                            model: binding.modelData.caps
                            KeyCap {}
                        }
                    }
                }
            }
        }
    }
}
