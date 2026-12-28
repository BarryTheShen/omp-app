import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "details.mjs" as D
import "helperlist.mjs" as Rows
import "keys.mjs" as KeyTable
import "vendor/helpers.mjs" as H

// One of a chat's helpers (omp's subagents) in the chat's place (the web's `agents/HelperView.tsx`): what it was told, what
// it does as it does it, its numbers, Stop while it works, and a box to write to it. One that has finished goes on with a
// message. Esc leads back to its chat, which stays open under it. Its log is read from its file by a session of its own
// (`startLog`), before the chat is open.
FocusScope {
    id: view
    objectName: "helper-view"
    required property var session
    /** Which one (`omp_core::place`): its `id`, its transcript `file` and its `chat`. */
    required property var place
    /** Its chat's name; "" while it is not known. */
    property string title: ""
    /** `session.chatDetails` of its chat, parsed; null while that opens. */
    property var details: null
    /** Whether it is in the middle of the window. */
    property bool shown: true
    signal chatWanted()
    /** The chat with the list of all of them. */
    signal allWanted()
    signal openThread(string id)

    readonly property var agents: details?.agents ?? []
    /** How many more there are; null until the chat's helpers were read. */
    readonly property var unread: details?.agentsUnread ?? null
    readonly property var agent: agents.find((one) => one.id === place.id) ?? null
    // An old one is not among the newest, which come with the chat.
    readonly property bool missing: shown && agent === null && unread !== null
    onMissingChanged: if (missing) session.readAllAgents()
    readonly property bool running: agent !== null && H.agentRuns(agent)
    readonly property string file: agent?.sessionFile ?? place.file
    readonly property string name: H.helperName(place.id, agents)
    readonly property int count: agents.length + (unread ?? 0)
    /** What is known of its log (`agentLog`); null until it is read. */
    readonly property var known: {
        const known = log.agentLog === "" ? null : JSON.parse(log.agentLog)
        return known !== null && known.file === file ? known : null
    }
    readonly property string model: agent?.progress?.resolvedModel ?? known?.model ?? ""

    Accessible.role: Accessible.Grouping
    Accessible.name: name
    Keys.onEscapePressed: chatWanted()

    // Another one shows: its log opens at its end, or where it was left.
    readonly property string which: place.chat + " " + place.id
    onWhichChanged: another()
    function another() {
        transcript.showPlaceOf(which)
        brief.open = false
        mark = null
        countOn()
        stopping = false
        soon.restart()
    }
    /** The keys are the view's from the start, so that Esc leads back and stops nothing in the chat. */
    onShownChanged: if (shown) soon.restart()
    Component.onCompleted: soon.restart()
    Timer { id: soon; interval: 0; onTriggered: if (view.shown && !view.activeFocus) view.forceActiveFocus() }
    // Stop goes away as it ends: the keys it had stay in the view.
    onRunningChanged: {
        soon.restart()
        follow()
        countOn()
    }

    Session {
        id: log
        property bool begun: false
        Component.onCompleted: {
            log.startLog(view.session.server)
            begun = true
            view.follow()
        }
    }
    Connections {
        target: view.session
        function onServerChanged() { log.startLog(view.session.server) }
    }
    onFileChanged: follow()
    // Put away, it is not read on; what was read of it stays.
    readonly property bool followed: shown && running
    onFollowedChanged: follow()
    function follow() { if (log.begun) log.followAgent(file, followed) }

    // How long it has worked: omp says it now and then, and it is counted on from there (the web's `useRunTime`).
    property var mark: null
    property double now: Date.now()
    readonly property var reported: agent?.progress?.durationMs
    onReportedChanged: countOn()
    function countOn() {
        now = Date.now()
        if (reported !== undefined && (mark === null || mark.reported !== reported)) mark = H.markRunTime(mark, reported, now, running)
    }
    Timer { interval: 1000; repeat: true; running: view.shown && view.running; onTriggered: view.now = Date.now() }
    readonly property var ran: agent === null ? null : reported !== undefined && mark !== null ? H.runTimeAt(mark, now, running) : H.workedFor(agent, now)
    readonly property var facts: Rows.numbersOf(agent, ran).concat(
        model === "" ? [] : [D.agentModel(model, (provider, id) => session.modelName(provider, id))])

    property bool stopping: false
    PortCalls { id: calls }
    function stopIt() {
        const at = which
        stopping = true
        box.say(null)
        const done = () => { if (view.which === at) view.stopping = false }
        calls.fresh("A0.chatSession", "request", { threadId: place.chat, method: "cancel_subagent", params: { subagentId: place.id } }, done, (why) => {
            if (view.which === at) box.say("Could not stop it: " + why)
            done()
        })
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // The way back to its chat, its name and state, its numbers, and Stop while it works.
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.topMargin: 6
            spacing: 4
            AbstractButton {
                id: back
                objectName: "helper-back"
                Layout.maximumWidth: Math.ceil(implicitWidth)
                Layout.fillWidth: true
                implicitHeight: 24
                rightPadding: 8
                focusPolicy: Qt.TabFocus
                Accessible.name: "Back to " + backTo.text
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: "Back to its chat  " + KeyTable.keycap(KeyTable.binding("helper").hotkey)
                onClicked: view.chatWanted()
                contentItem: RowLayout {
                    spacing: 2
                    Icon { shape: "chevron-left"; size: 14; color: back.hovered ? Theme.t1 : Theme.t3 }
                    Label {
                        id: backTo
                        Layout.fillWidth: true
                        text: view.title === "" ? "Its chat" : view.title
                        textFormat: Text.PlainText
                        color: back.hovered ? Theme.t1 : Theme.t3
                        font.pixelSize: Theme.small
                        elide: Text.ElideRight
                        maximumLineCount: 1
                    }
                }
                background: Rectangle { radius: Theme.radius(4); color: "transparent"; border.width: back.visualFocus ? 2 : 0; border.color: Theme.accent }
            }
            Item { Layout.fillWidth: true }
            PanelButton {
                visible: view.count > 1
                tiny: true
                text: "All " + view.count
                tip: "All " + view.count + " subagents of the chat"
                words: Theme.t3
                font.weight: Font.Normal
                onClicked: view.allWanted()
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 12
            Layout.rightMargin: 8
            Layout.topMargin: 2
            Layout.bottomMargin: 6
            spacing: 8
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 0
                Label {
                    Layout.fillWidth: true
                    text: view.name
                    textFormat: Text.PlainText
                    color: Theme.t1
                    font.pixelSize: Theme.px(14)
                    font.weight: Font.Medium
                    elide: Text.ElideRight
                    maximumLineCount: 1
                    HoverHandler { id: overName }
                    ToolTip.visible: overName.hovered && truncated
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: view.name
                }
                Label {
                    objectName: "helper-facts"
                    Layout.fillWidth: true
                    readonly property string state: view.agent === null ? "" : H.STATE_WORDS[view.agent.status]
                    readonly property color ink: view.running ? Theme.t1 : view.agent?.status === "failed" ? Theme.bad : Theme.t3
                    // A fact goes to the next line whole.
                    readonly property var facts: view.facts.map((fact) => "· " + fact.replace(/ /g, "\u00a0"))
                    visible: text !== ""
                    text: (state === "" ? "" : "<font color=\"" + ink + "\">" + state + "</font> ") + facts.map(Rows.escaped).join(" ")
                    textFormat: Text.StyledText
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    font.features: ({ "tnum": 1 })
                    wrapMode: Text.Wrap
                    Accessible.name: [state].concat(view.facts).filter((fact) => fact !== "").join(" · ")
                    HoverHandler { id: overFacts }
                    ToolTip.visible: overFacts.hovered && view.model !== ""
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: view.model
                }
            }
            AppButton {
                id: stop
                visible: view.running
                variant: "outline"
                size: "sm"
                shape: "circle-stop"
                text: view.stopping ? "Stopping…" : "Stop"
                enabled: !view.stopping
                onClicked: view.stopIt()
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // What it was told: its first line, and the whole of it once opened.
        ColumnLayout {
            id: brief
            property bool open: false
            readonly property string whole: view.known?.brief ?? ""
            /** What omp's report has of it: a part. */
            readonly property string part: (view.agent?.assignment ?? view.agent?.task ?? "").trim()
            readonly property string words: whole !== "" ? whole : open && view.known?.briefProblem ? view.known.briefProblem : part
            /** Its log is not read from its beginning, which has it. */
            readonly property bool asks: open && whole === "" && view.known !== null
            onAsksChanged: if (asks) log.readBrief()
            visible: view.file !== ""
            Layout.fillWidth: true
            spacing: 0
            AbstractButton {
                id: briefHead
                objectName: "helper-brief"
                Layout.fillWidth: true
                implicitHeight: 32
                focusPolicy: Qt.TabFocus
                Accessible.name: "Its brief" + (brief.open || brief.words === "" ? "" : " " + brief.words.split("\n")[0])
                Accessible.checkable: true
                Accessible.checked: brief.open
                onClicked: brief.open = !brief.open
                contentItem: RowLayout {
                    spacing: 6
                    Icon { Layout.leftMargin: 12; shape: "chevron-right"; size: 12; rotation: brief.open ? 90 : 0; color: briefTitle.color }
                    Label { id: briefTitle; text: "Its brief"; color: briefHead.hovered ? Theme.t1 : Theme.t2; font.pixelSize: Theme.small; font.weight: Font.Medium }
                    Label {
                        Layout.fillWidth: true
                        Layout.rightMargin: 12
                        text: brief.open ? "" : brief.words.replace(/\s+/g, " ").slice(0, 400)
                        textFormat: Text.PlainText
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        elide: Text.ElideRight
                        maximumLineCount: 1
                    }
                }
                background: Rectangle { color: "transparent"; border.width: briefHead.visualFocus ? 2 : 0; border.color: Theme.accent }
            }
            Flickable {
                id: told
                visible: brief.open
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(view.height * 0.4, toldWords.implicitHeight + 12)
                clip: true
                contentWidth: width
                contentHeight: toldWords.implicitHeight + 12
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: AppScrollBar {}
                SmoothScroll {}
                TextEdit {
                    id: toldWords
                    x: 16
                    width: told.width - 32
                    readOnly: true
                    selectByMouse: true
                    wrapMode: TextEdit.Wrap
                    textFormat: TextEdit.PlainText
                    text: !brief.open ? "" : brief.words !== "" ? brief.words : "Reading it…"
                    color: Theme.t2
                    selectionColor: Theme.accentFill
                    selectedTextColor: "#ffffff"
                    font.family: Theme.sans
                    font.pixelSize: Theme.small
                    WaitProbe { name: "agent: its brief"; screen: "agent"; waiting: brief.asks && !view.known?.briefProblem }
                }
            }
            Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        }

        Item {
            Layout.fillWidth: true
            Layout.fillHeight: true
            ChatView {
                id: transcript
                anchors.fill: parent
                visible: view.known !== null
                session: log
                filesSession: view.session
                chatFolder: view.session.chatFolder
                threadIds: view.session.threadIds
                readOnly: true
                beginning: "Beginning of its log"
                onOpenThread: (id) => view.openThread(id)
            }
            Label {
                // Only once it takes a moment.
                property bool late: false
                readonly property bool gone: view.missing && view.unread === 0 && view.file === ""
                readonly property bool reading: view.file !== "" || view.agent === null && !gone
                anchors.centerIn: parent
                width: parent.width - 48
                visible: view.known === null && log.chatProblem === ""
                horizontalAlignment: Text.AlignHCenter
                text: gone ? "This helper is not there any more." : !reading ? "It has written nothing yet." : late ? "Reading what it did…" : ""
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
                Timer { interval: 500; running: view.shown && parent.visible && parent.reading; onTriggered: parent.late = true; onRunningChanged: if (running) parent.late = false }
                WaitProbe { name: "agent: what it did"; screen: "agent"; waiting: view.shown && parent.visible && parent.reading }
            }
        }
        Label {
            visible: text !== ""
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            // The transcript itself says why its older part did not come.
            text: log.chatProblem.indexOf("Older messages:") === 0 ? "" : log.chatProblem
            textFormat: Text.PlainText
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }
        HelperBox {
            id: box
            Layout.alignment: Qt.AlignHCenter
            Layout.fillWidth: true
            Layout.maximumWidth: 688
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.bottomMargin: 12
            visible: view.agent !== null && (shown || box.box.problem !== null)
            session: view.session
            chat: view.place.chat
            helper: view.place.id
            name: view.name
            running: view.running
            wakes: view.session.serverCan.includes("omp.cmd.wake_subagent")
        }
    }
}
