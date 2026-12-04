import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "details.mjs" as D

// The open chat's subagents, compact, as the web's Agents panel (`panels/agents/AgentsPanel.tsx`): each one's name,
// kind and state, and what it does now. The web opens its Agent Hub on a click; until this app has one, a click shows
// the agent's task where it is.
ScrollView {
    id: panel
    required property var session
    /** `session.chatDetails`, parsed: `{todos, goal, agents}`. */
    property var details: null
    property string openId: ""

    contentWidth: availableWidth
    clip: true

    readonly property var agents: details !== null ? details.agents : []

    ColumnLayout {
        width: panel.availableWidth
        spacing: 2

        Label {
            visible: panel.session.chatId === "" || panel.agents.length === 0
            Layout.fillWidth: true
            Layout.margins: 16
            text: panel.session.chatId === "" ? "Open a chat to see its agents."
                                              : "No subagents in this chat yet. omp starts them with its task tool."
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        Label {
            visible: panel.session.chatId !== "" && panel.agents.length > 0
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 4
            text: D.agentsLine(panel.agents)
            color: Theme.t3
            font.pixelSize: Theme.px(12)
        }
        Repeater {
            model: panel.session.chatId !== "" ? panel.agents : []
            delegate: ItemDelegate {
                id: row
                required property var modelData
                readonly property var said: D.AGENT_SAID[modelData.status] || D.AGENT_SAID.pending
                readonly property string name: modelData.description || modelData.id
                readonly property string now: D.doingNow(modelData)
                readonly property bool opened: panel.openId === modelData.id
                Layout.fillWidth: true
                Layout.leftMargin: 8
                Layout.rightMargin: 8
                focusPolicy: Qt.TabFocus
                Accessible.name: name + ": " + modelData.agent + ", " + said.said + (now === "" ? "" : ", " + now)
                onClicked: panel.openId = opened ? "" : modelData.id
                background: Rectangle { radius: Theme.radius(6); color: row.hovered || row.opened ? Theme.l1 : "transparent" }
                contentItem: ColumnLayout {
                    spacing: 2
                    RowLayout {
                        spacing: 8
                        Rectangle {
                            implicitWidth: 6
                            implicitHeight: 6
                            radius: 3
                            color: row.said.dot === "ok" ? Theme.ok : row.said.dot === "bad" ? Theme.bad
                                 : row.said.dot === "warn" ? Theme.warn : Theme.accentInk
                        }
                        Label {
                            Layout.fillWidth: true
                            text: row.name
                            color: Theme.t1
                            font.pixelSize: Theme.px(13)
                            elide: Text.ElideRight
                        }
                    }
                    Label {
                        Layout.fillWidth: true
                        Layout.leftMargin: 14
                        text: row.modelData.agent + " · " + row.said.said + (row.now === "" ? "" : " · " + row.now)
                        color: Theme.t3
                        font.pixelSize: Theme.px(12)
                        elide: Text.ElideRight
                    }
                    // Its task, where the web's Agent Hub would open.
                    Label {
                        visible: row.opened && (row.modelData.task || row.modelData.assignment || "") !== ""
                        Layout.fillWidth: true
                        Layout.leftMargin: 14
                        Layout.topMargin: 4
                        text: row.modelData.task || row.modelData.assignment || ""
                        color: Theme.t2
                        font.pixelSize: Theme.px(12)
                        wrapMode: Text.Wrap
                    }
                }
            }
        }
    }
}
