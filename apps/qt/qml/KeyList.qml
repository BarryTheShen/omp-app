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
                    // They are placed, not made anew for other lines: at other widths while the list was still being made
                    // (a style that came then), Qt gave up rows it had half made.
                    Item {
                        id: capsBox
                        Layout.alignment: Qt.AlignTop
                        Layout.maximumWidth: keyList.columnWidth * 0.55
                        // Caps on more than one line take all of it, as a wrapping flex box does.
                        Layout.minimumWidth: placed.lines > 1 ? keyList.columnWidth * 0.55 : implicitWidth
                        implicitWidth: Math.ceil(placed.widest)
                        implicitHeight: placed.height
                        /** Each cap's place in its line, how wide that line is, and its top; and what they take together. */
                        readonly property var placed: {
                            const most = keyList.columnWidth * 0.55
                            const all = { lines: 0, widest: 0, height: 0, left: [], line: [], top: [] }
                            // Built between frames, the caps come one by one: each is waited for.
                            if (capItems.built < capItems.count) return all
                            let first = 0
                            let used = 0
                            const end = (next) => {
                                for (let i = first; i < next; i++) all.line[i] = used
                                all.lines++
                                all.widest = Math.max(all.widest, used)
                                all.height = all.top[first] + capItems.itemAt(first).implicitHeight
                                first = next
                                used = 0
                            }
                            for (let i = 0; i < capItems.count; i++) {
                                const width = capItems.itemAt(i).implicitWidth
                                if (i > first && used + 4 + width > most) end(i)
                                all.left[i] = used + (i > first ? 4 : 0)
                                all.top[i] = all.lines === 0 ? 0 : all.height + 4
                                used = all.left[i] + width
                            }
                            if (capItems.count > 0) end(capItems.count)
                            return all
                        }
                        Repeater {
                            id: capItems
                            property int built: 0
                            onItemAdded: built += 1
                            onItemRemoved: built -= 1
                            model: binding.modelData.caps
                            KeyCap {
                                required property int index
                                visible: index < capsBox.placed.line.length
                                x: visible ? Math.ceil(capsBox.width) - Math.ceil(capsBox.placed.line[index]) + capsBox.placed.left[index] : 0
                                y: visible ? capsBox.placed.top[index] : 0
                            }
                        }
                    }
                }
            }
        }
    }
}
