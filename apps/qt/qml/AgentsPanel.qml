import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "details.mjs" as D

// The open chat's subagents, as the web's Agents panel (`panels/agents/AgentsPanel.tsx`): each one's name, kind and
// state, and what it does now. A click opens it below the list, as the web's Agent Hub (`agents/AgentHub.tsx`): its
// state and model, its numbers (tokens, context, cost, tools, time), its log as it grows (a session of its own reads its
// file, `followAgent`), and Kill and a message box while it runs. Qt showed only the agent's task (live test, round 21).
Item {
    id: panel
    required property var session
    /** `session.chatDetails`, parsed: `{todos, goal, agents}`. */
    property var details: null
    property string openId: ""

    readonly property var agents: details !== null ? details.agents : []
    readonly property var chosen: panel.agents.find((agent) => agent.id === panel.openId) || null
    readonly property string chosenFile: chosen !== null && chosen.sessionFile ? chosen.sessionFile : ""
    readonly property bool chosenRunning: chosen !== null && D.agentRunning(chosen)
    /** What a Kill or a message to the chosen agent ran into. */
    property string problem: ""
    /** The message to the chosen agent being written; it goes once omp has taken it (the web's draft). */
    property string draft: ""
    property bool steering: false
    onOpenIdChanged: {
        problem = ""
        draft = ""
        steering = false
    }
    // An agent gone from the list (another chat opened) closes.
    onAgentsChanged: if (openId !== "" && chosen === null) openId = ""

    Connections {
        target: panel.session
        function onAgentActed(id, problem) {
            if (id !== panel.openId) return
            panel.problem = problem
            if (panel.steering && problem === "") panel.draft = ""
            panel.steering = false
        }
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        ScrollView {
            id: list
            readonly property Item wheel: SmoothScroll { parent: list; anchors.fill: parent; z: 10; flickable: list.contentItem as Flickable }
            Layout.fillWidth: true
            Layout.fillHeight: panel.chosen === null
            Layout.preferredHeight: panel.chosen === null ? -1 : Math.round(panel.height * 0.4)
            contentWidth: availableWidth
            clip: true

            ColumnLayout {
                width: list.availableWidth
                spacing: 2

                Label {
                    visible: panel.session.chatId === "" || panel.agents.length === 0
                    Layout.fillWidth: true
                    Layout.margins: 16
                    Layout.topMargin: 12
                    Layout.bottomMargin: 12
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
                KeyedRepeater {
                    items: panel.session.chatId !== "" ? panel.agents : []
                    delegate: ItemDelegate {
                        id: row
                        required property string json
                        readonly property var modelData: JSON.parse(json)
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
                                    color: row.said.dot === "ok" ? Theme.okBase : row.said.dot === "bad" ? Theme.badBase
                                         : row.said.dot === "warn" ? Theme.warnBase : Theme.accentInk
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
                        }
                    }
                }
            }
        }

        // The chosen agent, as the web's Agent Hub's drawer.
        Loader {
            Layout.fillWidth: true
            Layout.fillHeight: true
            active: panel.chosen !== null
            visible: active
            sourceComponent: agentLog
        }
    }

    Component {
        id: agentLog
        ColumnLayout {
            id: log
            spacing: 6
            readonly property var agent: panel.chosen
            readonly property var progress: agent !== null && agent.progress ? agent.progress : null
            readonly property string name: agent !== null ? (agent.description || agent.id) : ""
            readonly property var context: D.contextPercent(progress)

            // Its log, read by a session of its own: newest part first, followed while it runs.
            Session {
                id: logSession
                Component.onCompleted: logSession.startPane()
                onStateChanged: log.follow()
            }
            function follow() {
                if (logSession.state === "connected") logSession.followAgent(panel.chosenFile, panel.chosenRunning)
            }
            Connections {
                target: panel
                function onChosenFileChanged() { log.follow() }
                function onChosenRunningChanged() { log.follow() }
            }
            Component.onDestruction: logSession.followAgent("", false)

            Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
            RowLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 12
                Layout.rightMargin: 8
                spacing: 6
                Label {
                    Layout.fillWidth: true
                    text: log.name
                    color: Theme.t1
                    font.pixelSize: Theme.px(13)
                    font.weight: Font.Medium
                    elide: Text.ElideRight
                }
                Chip {
                    text: log.agent !== null ? log.agent.status : ""
                    ink: log.agent === null ? Theme.t3 : log.agent.status === "completed" ? Theme.ok
                       : log.agent.status === "failed" || log.agent.status === "aborted" ? Theme.bad : Theme.accentInk
                }
                Chip {
                    visible: log.progress !== null && !!log.progress.resolvedModel
                    text: visible ? D.agentModel(log.progress.resolvedModel, []) : ""
                    ink: Theme.t2
                    ToolTip.visible: modelHover.hovered
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: visible ? log.progress.resolvedModel : ""
                    HoverHandler { id: modelHover }
                }
                AppButton {
                    visible: panel.chosenRunning
                    variant: "destructive"
                    size: "sm"
                    text: "Kill"
                    onClicked: {
                        panel.problem = ""
                        panel.session.killAgent(panel.openId)
                    }
                }
                ToolButton {
                    id: closeLog
                    Accessible.name: "Close " + log.name
                    implicitWidth: 24
                    implicitHeight: 24
                    onClicked: panel.openId = ""
                    contentItem: Item { Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: closeLog.hovered ? Theme.t1 : Theme.t3 } }
                    background: Rectangle { radius: Theme.radius(6); color: closeLog.hovered ? Theme.l1 : "transparent" }
                }
            }
            // Its numbers, as the web's: tokens, the context it fills, cost, tools, run time.
            RowLayout {
                visible: log.progress !== null
                Layout.fillWidth: true
                Layout.leftMargin: 12
                Layout.rightMargin: 12
                spacing: 12
                Stat { label: "tok"; value: log.progress !== null ? D.fmtTokens(log.progress.tokens) : "" }
                RowLayout {
                    visible: log.context !== null
                    spacing: 4
                    Label { text: "ctx"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                    Rectangle {
                        implicitWidth: 40
                        implicitHeight: 4
                        radius: 2
                        color: Theme.l2
                        Rectangle {
                            width: parent.width * (log.context === null ? 0 : log.context / 100)
                            height: parent.height
                            radius: 2
                            color: log.context !== null && log.context > 80 ? Theme.warnBase : Theme.accent
                        }
                    }
                }
                Stat { label: "cost"; value: log.progress !== null ? D.fmtCost(log.progress.cost) : "" }
                Stat { label: "tools"; value: log.progress !== null ? String(log.progress.toolCount || 0) : "" }
                Stat { label: ""; value: log.progress !== null ? D.fmtDuration(log.progress.durationMs) : "" }
                Item { Layout.fillWidth: true }
            }
            ChatView {
                visible: panel.chosenFile !== ""
                Layout.fillWidth: true
                Layout.fillHeight: true
                session: logSession
                readOnly: true
                beginning: "Beginning of its log"
            }
            Label {
                visible: panel.chosenFile === ""
                Layout.fillWidth: true
                Layout.fillHeight: true
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
                text: "No transcript yet"
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
            Label {
                visible: logSession.chatProblem !== ""
                Layout.fillWidth: true
                Layout.leftMargin: 12
                Layout.rightMargin: 12
                text: logSession.chatProblem
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            Label {
                visible: panel.problem !== ""
                Layout.fillWidth: true
                Layout.leftMargin: 12
                Layout.rightMargin: 12
                text: panel.problem
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            // A message to it while it runs (omp's `steer_subagent`).
            RowLayout {
                visible: panel.chosenRunning
                Layout.fillWidth: true
                Layout.leftMargin: 8
                Layout.rightMargin: 8
                Layout.bottomMargin: 8
                spacing: 6
                AppField {
                    id: steer
                    Layout.fillWidth: true
                    placeholderText: "Message " + log.name + "…"
                    Accessible.name: "Message " + log.name
                    text: panel.draft
                    onTextEdited: panel.draft = text
                    onAccepted: log.send()
                }
                AppButton {
                    text: "Send"
                    size: "sm"
                    enabled: steer.text.trim() !== ""
                    onClicked: log.send()
                }
            }
            function send() {
                const message = panel.draft.trim()
                if (message === "") return
                panel.problem = ""
                panel.steering = true
                panel.session.steerAgent(panel.openId, message)
            }
        }
    }

    component Chip: Label {
        property color ink: Theme.t2
        color: ink
        font.pixelSize: Theme.px(12)
        leftPadding: 6
        rightPadding: 6
        topPadding: 1
        bottomPadding: 1
        background: Rectangle { radius: Theme.radius(4); color: "transparent"; border.color: Theme.l2 }
    }
    component Stat: RowLayout {
        property string label: ""
        property string value: ""
        spacing: 4
        Label { visible: parent.label !== ""; text: parent.label; color: Theme.t3; font.pixelSize: Theme.px(12) }
        Label { text: parent.value; color: Theme.t1; font.family: Theme.mono; font.pixelSize: Theme.px(12) }
    }
}
