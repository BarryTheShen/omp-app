import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A

// What wakes an agent, as its page lists it, each with a switch (the web's `standing/Wakes.tsx`).
ColumnLayout {
    id: wakes
    required property var agents
    required property var agent
    /** What wakes it but cannot just now, by the wake's id. */
    required property var problems
    /** The reader's time zone. */
    property string zone: ""
    property string problem: ""
    spacing: 8

    readonly property string agentId: agent.id
    onAgentIdChanged: problem = ""
    function change(how) {
        const id = agentId
        problem = ""
        agents.change((as) => A.withFields(as, { wakes: how(as.wakes) }), (words) => { if (wakes.agentId === id) wakes.problem = words })
    }

    Label {
        Layout.fillWidth: true
        visible: wakes.agent.wakes.length === 0
        text: "Nothing yet: it works when you give it a job."
        color: Theme.t3
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
    }
    SteadyRepeater {
        places: wakes.agent.wakes.length
        delegate: Rectangle {
            id: row
            required property int index
            readonly property var wake: wakes.agent.wakes[index] ?? { id: "", kind: "chat", on: false, text: "" }
            readonly property string words: A.wakeWords(wake, wakes.zone)
            Layout.fillWidth: true
            implicitHeight: parts.implicitHeight + 14
            radius: Theme.radius(8)
            color: "transparent"
            border.color: Theme.l2
            RowLayout {
                id: parts
                x: 13
                y: 7
                width: parent.width - 20
                spacing: 8
                Icon { Layout.alignment: Qt.AlignTop; Layout.topMargin: 6; shape: A.wakeKind(row.wake.kind).shape; size: 16; color: Theme.t3 }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 4
                    Layout.bottomMargin: 4
                    spacing: 2
                    Label { Layout.fillWidth: true; text: row.words; textFormat: Text.PlainText; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                    Label {
                        Layout.fillWidth: true
                        visible: text !== ""
                        text: row.wake.text
                        textFormat: Text.PlainText
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                        maximumLineCount: 2
                        elide: Text.ElideRight
                    }
                    Label { Layout.fillWidth: true; visible: text !== ""; text: wakes.problems[row.wake.id] ?? ""; textFormat: Text.PlainText; color: Theme.warn; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                }
                AppSwitch {
                    Layout.alignment: Qt.AlignTop
                    Layout.topMargin: 7
                    Accessible.name: row.words
                    on: row.wake.on
                    onToggled: {
                        const id = row.wake.id
                        const next = checked
                        wakes.change((all) => all.map((each) => each.id === id ? A.withFields(each, { on: next }) : each))
                        follow()
                    }
                }
                QuietButton {
                    Layout.alignment: Qt.AlignTop
                    Layout.topMargin: 2
                    shape: "trash"
                    tip: "Remove: " + row.words
                    onClicked: {
                        const id = row.wake.id
                        wakes.change((all) => all.filter((each) => each.id !== id))
                    }
                }
            }
        }
    }
    Problem { Layout.fillWidth: true; text: wakes.problem }
}
