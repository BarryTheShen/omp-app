import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "details.mjs" as D

// omp's todo list, phase by phase, each task with its state (the web's `TodoList.tsx`): the pill over the message box and
// the Progress panel show it.
ColumnLayout {
    id: list
    property var phases: []
    spacing: 12
    Accessible.role: Accessible.Grouping
    Accessible.name: "Todos"
    Repeater {
        model: D.tasksOf(list.phases).length > 0 ? list.phases : []
        delegate: ColumnLayout {
            id: phase
            required property var modelData
            Layout.fillWidth: true
            spacing: 4
            Label { Layout.fillWidth: true; text: phase.modelData.name; textFormat: Text.PlainText; color: Theme.t3; font.pixelSize: Theme.small; font.weight: Font.Medium; wrapMode: Text.Wrap }
            Repeater {
                model: phase.modelData.tasks
                delegate: RowLayout {
                    required property var modelData
                    readonly property var said: D.TODO_SAID[modelData.status] || D.TODO_SAID.pending
                    Layout.fillWidth: true
                    spacing: 8
                    Accessible.role: Accessible.ListItem
                    Accessible.name: said.said + ": " + modelData.content
                    // The task's mark, the web's: a ring to do, a dot in it now, a tick done, a bar dropped.
                    Icon {
                        Layout.alignment: Qt.AlignTop
                        Layout.topMargin: 1
                        shape: said.mark === "now" ? "circle-dot" : said.mark === "done" ? "circle-check"
                             : said.mark === "dropped" ? "circle-minus" : "circle"
                        color: said.mark === "now" ? Theme.accentInk : said.mark === "done" ? Theme.ok : Theme.t3
                    }
                    Label {
                        Layout.fillWidth: true
                        text: modelData.content
                        textFormat: Text.PlainText
                        color: said.mark === "now" ? Theme.t1 : said.mark === "todo" ? Theme.t2 : Theme.t3
                        font.pixelSize: Theme.body
                        font.strikeout: said.mark === "done" || said.mark === "dropped"
                        wrapMode: Text.Wrap
                    }
                }
            }
        }
    }
}
