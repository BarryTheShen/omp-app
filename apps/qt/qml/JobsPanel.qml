import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "details.mjs" as D

// The open chat's background jobs, as the web's Jobs panel (`panels/jobs/JobsPanel.tsx`): Pause all chats and Resume
// all above, then running and recent jobs; a click opens a job's command and output with Cancel job for one of the
// chat's own; a subagent's task opens that subagent. The list is followed on the server's status hub while the panel shows (an older server is asked every
// second), and an open job's output is read every second while it runs.
Item {
    id: panel
    required property var session
    /** Whether the panel shows: it reads only then. */
    property bool shown: false
    property string openId: ""
    /** A task's agent, one of the chat's helpers, is wanted (`HelperView`). */
    signal helperWanted(string id)
    property real now: Date.now()

    readonly property var read: {
        try {
            return session.chatJobs === "" ? null : JSON.parse(session.chatJobs)
        } catch (error) {
            return null
        }
    }
    readonly property var list: read !== null && read.jobs ? read.jobs : null
    readonly property var jobs: list === null ? [] : list.running.concat(list.recent)
    readonly property var opened: openId === "" ? null : (jobs.find((job) => job.id === openId) || null)
    readonly property var detail: {
        try {
            const shown = session.jobDetail === "" ? null : JSON.parse(session.jobDetail)
            return shown !== null && shown.id === openId ? shown : null
        } catch (error) {
            return null
        }
    }
    readonly property var said: {
        try {
            return session.pauseAllSaid === "" ? null : JSON.parse(session.pauseAllSaid)
        } catch (error) {
            return null
        }
    }

    function readNow() {
        session.readJobs()
        if (openId !== "") session.inspectJob(openId)
        now = Date.now()
    }
    onShownChanged: shown ? readNow() : session.stopJobs()
    Connections {
        target: panel.session
        function onChatIdChanged() {
            panel.openId = ""
            if (panel.shown) panel.readNow()
        }
    }
    onOpenIdChanged: session.inspectJob(openId)
    Timer {
        interval: 1000
        repeat: true
        running: panel.shown
        // A settled job's output no longer changes: only the list is asked for then (nothing is sent while it is
        // followed; after a lost link this follows it again).
        onTriggered: {
            panel.session.readJobs()
            if (panel.opened !== null && panel.opened.status === "running") panel.session.inspectJob(panel.openId)
            panel.now = Date.now()
        }
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // Pause all and Resume all, and what the last one did.
        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            spacing: 4
            RowLayout {
                spacing: 8
                PanelButton { text: "Pause all chats"; raised: true; onClicked: panel.session.pauseAll(true) }
                PanelButton { text: "Resume all"; onClicked: panel.session.pauseAll(false) }
            }
            Label {
                visible: panel.said !== null
                Layout.fillWidth: true
                text: panel.said !== null ? panel.said.text : ""
                color: panel.said !== null && panel.said.failed ? Theme.bad : Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        Label {
            visible: panel.session.chatId === "" || panel.read === null || (panel.read.older === true) || (panel.list === null && panel.read.problem !== null)
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            text: panel.session.chatId === "" ? "Open a chat to see its background jobs."
                : panel.read !== null && panel.read.older === true ? "This app server cannot list background jobs yet; it needs an update."
                : panel.read !== null && panel.read.problem ? panel.read.problem
                : "Reading the background jobs…"
                WaitProbe { name: "jobs: list"; screen: "jobs"; waiting: panel.session.chatId !== "" && panel.read === null }
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }

        // The jobs.
        ColumnLayout {
            visible: panel.session.chatId !== "" && panel.list !== null && panel.openId === ""
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 2
            ColumnLayout {
                visible: panel.jobs.length === 0
                Layout.fillWidth: true
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                spacing: 4
                Label { text: "No background jobs"; color: Theme.t2; font.pixelSize: Theme.px(13) }
                Label {
                    Layout.fillWidth: true
                    text: "Commands and subagent tasks started in the background show up here while they run."
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                }
            }
            Label {
                visible: panel.jobs.length > 0
                Layout.leftMargin: 16
                Layout.bottomMargin: 4
                text: panel.list !== null ? D.summaryOf(panel.list) : ""
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
            KeyedRepeater {
                items: panel.jobs
                delegate: ItemDelegate {
                    id: row
                    required property string json
                    readonly property var modelData: JSON.parse(json)
                    readonly property var said: D.JOB_SAID[modelData.status] || D.JOB_SAID.running
                    readonly property bool mono: modelData.type !== "task"
                    readonly property string age: D.ageOf(modelData, panel.now)
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.rightMargin: 8
                    focusPolicy: Qt.TabFocus
                    Accessible.name: D.jobLabel(modelData) + ": " + modelData.type + ", " + said.said.toLowerCase() + ", " + age
                    onClicked: modelData.type === "task" && modelData.agentId ? panel.helperWanted(modelData.agentId) : panel.openId = modelData.id
                    background: Rectangle { radius: Theme.radius(6); color: row.hovered ? Theme.l1 : "transparent" }
                    contentItem: ColumnLayout {
                        spacing: 2
                        RowLayout {
                            spacing: 8
                            Rectangle {
                                implicitWidth: 6
                                implicitHeight: 6
                                radius: 3
                                color: row.said.dot === "ok" ? Theme.okBase : row.said.dot === "bad" ? Theme.badBase
                                     : row.said.dot === "faint" ? Theme.t3 : Theme.accentInk
                            }
                            Label {
                                Layout.fillWidth: true
                                text: D.jobLabel(row.modelData)
                                color: Theme.t1
                                font.family: row.mono ? Theme.mono : Theme.sans
                                font.pixelSize: row.mono ? Theme.px(12) : Theme.px(13)
                                elide: Text.ElideRight
                                maximumLineCount: 1
                            }
                        }
                        Label {
                            Layout.leftMargin: 14
                            text: row.modelData.type + " · " + row.said.said + " · " + row.age
                            color: Theme.t3
                            font.pixelSize: Theme.px(12)
                        }
                    }
                }
            }
            Label {
                visible: panel.read !== null && !!panel.read.problem
                Layout.fillWidth: true
                Layout.margins: 16
                Layout.topMargin: 12
                Layout.bottomMargin: 12
                text: panel.read !== null && panel.read.problem ? panel.read.problem : ""
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
                Accessible.role: Accessible.AlertMessage
            }
            Item { Layout.fillHeight: true }
        }

        // One job: its state, facts, command and output; Cancel job for one of the chat's own while it runs.
        ColumnLayout {
            visible: panel.session.chatId !== "" && panel.list !== null && panel.openId !== ""
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 10
            spacing: 10
            readonly property var job: panel.opened
            readonly property var info: panel.detail !== null && panel.detail.job ? panel.detail.job : null
            readonly property var said: job !== null ? (D.JOB_SAID[job.status] || null) : null
            id: jobView
            PanelButton { shape: "chevron-left"; text: "All jobs"; onClicked: panel.openId = "" }
            Label {
                visible: jobView.job === null
                text: "omp no longer keeps this job."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
            }
            ColumnLayout {
                visible: jobView.job !== null
                spacing: 2
                RowLayout {
                    spacing: 8
                    Rectangle {
                        implicitWidth: 6
                        implicitHeight: 6
                        radius: 3
                        color: jobView.said === null ? Theme.t3 : jobView.said.dot === "ok" ? Theme.okBase : jobView.said.dot === "bad" ? Theme.badBase
                             : jobView.said.dot === "faint" ? Theme.t3 : Theme.accentInk
                    }
                    Label { text: jobView.said !== null ? jobView.said.said : ""; color: Theme.t1; font.pixelSize: Theme.px(13) }
                }
                Label {
                    text: jobView.job !== null ? jobView.job.type + " · " + jobView.job.id + " · " + D.ageOf(jobView.job, panel.now) : ""
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                }
            }
            GridLayout {
                visible: jobView.job !== null
                columns: 2
                columnSpacing: 12
                rowSpacing: 4
                Label { visible: jobView.job !== null && !!jobView.job.agentId; text: "Agent"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.job !== null && !!jobView.job.agentId; text: jobView.job !== null && jobView.job.agentId ? jobView.job.agentId : ""; color: Theme.t1; font.family: Theme.mono; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.info !== null && !!jobView.info.cwd; text: "Directory"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.info !== null && !!jobView.info.cwd; Layout.fillWidth: true; text: jobView.info !== null && jobView.info.cwd ? jobView.info.cwd : ""; color: Theme.t1; font.family: Theme.mono; font.pixelSize: Theme.px(12); wrapMode: Text.WrapAnywhere }
                Label { visible: jobView.info !== null && !!jobView.info.pids && jobView.info.pids.length > 0; text: jobView.info !== null && jobView.info.pids && jobView.info.pids.length > 1 ? "PIDs" : "PID"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.info !== null && !!jobView.info.pids && jobView.info.pids.length > 0; text: jobView.info !== null && jobView.info.pids ? jobView.info.pids.join(", ") : ""; color: Theme.t1; font.family: Theme.mono; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.info !== null && jobView.info.exitCode !== undefined && jobView.info.exitCode !== null; text: "Exit code"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.info !== null && jobView.info.exitCode !== undefined && jobView.info.exitCode !== null; text: jobView.info !== null ? String(jobView.info.exitCode) : ""; color: jobView.info !== null && jobView.info.exitCode === 0 ? Theme.ok : Theme.bad; font.family: Theme.mono; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.info !== null && !!jobView.info.artifactId; text: "Full output"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { visible: jobView.info !== null && !!jobView.info.artifactId; Layout.fillWidth: true; text: jobView.info !== null ? (jobView.info.outputUrl || ("artifact://" + jobView.info.artifactId)) : ""; color: Theme.t1; font.family: Theme.mono; font.pixelSize: Theme.px(12); wrapMode: Text.WrapAnywhere }
            }
            // The command (a subagent's task has none).
            Rectangle {
                readonly property string command: jobView.info !== null && jobView.info.command ? jobView.info.command
                                                : jobView.job !== null && jobView.job.type !== "task" ? jobView.job.label : ""
                visible: jobView.job !== null && command !== ""
                Layout.fillWidth: true
                Layout.maximumHeight: 128
                implicitHeight: commandText.implicitHeight + 12
                radius: Theme.radius(6)
                color: Theme.l1
                clip: true
                TextEdit {
                    id: commandText
                    x: 8
                    y: 6
                    width: parent.width - 16
                    readOnly: true
                    selectByMouse: true
                    wrapMode: TextEdit.WrapAnywhere
                    text: parent.command
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(12)
                }
            }
            Label {
                visible: jobView.job !== null
                text: jobView.info !== null && jobView.info.outputCut === true ? "Output, its last 64 KiB" : "Output"
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
            // The output keeps to its end while the reader is there, as a terminal does.
            Rectangle {
                visible: jobView.job !== null
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumHeight: 64
                radius: Theme.radius(6)
                color: Theme.l1
                ScrollView {
                    id: outputScroll
                    readonly property Item wheel: SmoothScroll { parent: outputScroll; anchors.fill: parent; z: 10; flickable: outputScroll.contentItem as Flickable }
                    anchors.fill: parent
                    anchors.margins: 6
                    contentWidth: availableWidth
                    clip: true
                    property bool atEnd: true
                    TextEdit {
                        width: outputScroll.availableWidth
                        readOnly: true
                        selectByMouse: true
                        wrapMode: TextEdit.WrapAnywhere
                        text: jobView.info !== null && jobView.info.output ? jobView.info.output
                            : panel.detail === null ? "Reading…" : "No output yet."
                            WaitProbe { name: "jobs: its output"; screen: "jobs"; waiting: panel.detail === null && !(jobView.info !== null && jobView.info.output) }
                        color: Theme.t2
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                        onTextChanged: if (outputScroll.atEnd)
                            // Another job may show by then, its output's view gone.
                            Qt.callLater(() => { if (outputScroll) outputScroll.ScrollBar.vertical.position = 1 - outputScroll.ScrollBar.vertical.size })
                    }
                    Connections {
                        target: outputScroll.ScrollBar.vertical
                        function onPositionChanged() {
                            const bar = outputScroll.ScrollBar.vertical
                            outputScroll.atEnd = bar.position + bar.size >= 0.995
                        }
                    }
                }
            }
            PanelButton {
                visible: jobView.job !== null && jobView.job.status === "running" && jobView.job.own === true
                text: "Cancel job"
                outlined: true
                onClicked: panel.session.cancelJob(panel.openId)
            }
            Label {
                visible: panel.detail !== null && !!panel.detail.problem
                Layout.fillWidth: true
                text: panel.detail !== null && panel.detail.problem ? panel.detail.problem : ""
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
                Accessible.role: Accessible.AlertMessage
            }
        }
        // Keeps the rest at the top while there is no list to fill the room.
        Item {
            visible: panel.openId === ""
            Layout.fillHeight: true
        }
    }
}
