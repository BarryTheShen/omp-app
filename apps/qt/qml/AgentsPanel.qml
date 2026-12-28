import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/helpers.mjs" as H

// The open chat's subagents, as the web's Subagents panel (`panels/agents/AgentsPanel.tsx`): each one's name, kind and
// state, and what it does now, in the words of the chat list. A click opens it in the chat's place (`HelperView`).
Item {
    id: panel
    required property var session
    /** `session.chatDetails`, parsed: `{todos, goal, agents, agentsUnread}`. */
    property var details: null
    /** Whether the panel shows: all of them are read only then. */
    property bool shown: false
    signal helperWanted(string id)

    readonly property var agents: session.chatId !== "" && details !== null ? details.agents : []
    // The chat came with its newest only; again after a read that failed.
    readonly property int unread: details?.agentsUnread ?? 0
    readonly property bool wants: shown && unread > 0
    onWantsChanged: if (wants) session.readAllAgents()

    Label {
        visible: panel.agents.length === 0
        x: 16
        y: 12
        width: parent.width - 32
        text: panel.session.chatId === "" ? "Open a chat to see its agents."
                                          : "No subagents in this chat yet. The chat starts them itself, each for a piece of its work."
        color: Theme.t3
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
    }
    ListView {
        id: list
        objectName: "subagents"
        anchors.fill: parent
        visible: panel.agents.length > 0
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        SmoothScroll {}
        ScrollBar.vertical: AppScrollBar {}
        KeyedRows {
            id: rows
            view: list
            atOnce: 12
            // Nothing is made for a panel that is put away.
            items: panel.shown ? panel.agents.map((agent) => ({ id: agent.id, name: H.helperName(agent.id, panel.agents), kind: agent.agent, status: agent.status,
                                                                now: H.agentRuns(agent) ? H.doingNow(agent) ?? "" : "" })) : []
            keyOf: (item) => item.id
        }
        model: rows.model
        header: Label {
            width: ListView.view.width
            leftPadding: 16
            rightPadding: 16
            topPadding: 12
            bottomPadding: 6
            text: H.agentsSaid(panel.agents.filter(H.agentRuns).length, panel.agents.length + panel.unread)
            color: Theme.t3
            font.pixelSize: Theme.small
            elide: Text.ElideRight
        }
        delegate: ItemDelegate {
            id: row
            required property string json
            readonly property var item: JSON.parse(json)
            readonly property string said: H.stateSaid(item)
            x: 8
            width: ListView.view.width - 16
            focusPolicy: Qt.TabFocus
            Accessible.name: item.name + ": " + item.kind + ", " + said + (item.now === "" ? "" : ", " + item.now)
            onClicked: panel.helperWanted(item.id)
            background: Rectangle { radius: Theme.radius(6); color: row.hovered ? Theme.l1 : "transparent" }
            contentItem: ColumnLayout {
                spacing: 2
                RowLayout {
                    spacing: 8
                    Rectangle {
                        implicitWidth: 6
                        implicitHeight: 6
                        radius: 3
                        color: row.item.status === "completed" ? Theme.okBase : row.item.status === "failed" ? Theme.badBase
                             : row.item.status === "aborted" ? Theme.warnBase : Theme.accentInk
                    }
                    Label {
                        Layout.fillWidth: true
                        text: row.item.name
                        textFormat: Text.PlainText
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                        elide: Text.ElideRight
                    }
                }
                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 14
                    text: [row.item.kind, row.said, row.item.now].filter((words) => words !== "").join(" · ")
                    textFormat: Text.PlainText
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    elide: Text.ElideRight
                    maximumLineCount: 1
                }
            }
        }
    }
}
