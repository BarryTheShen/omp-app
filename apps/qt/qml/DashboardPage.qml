import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "dashboard.mjs" as D

// Dashboard: overview, chats, questions, tasks, to-dos and usage, read from the same server ports as the web page.
Popup {
    id: dashboard
    property var appSession
    property var runningModels: []
    property var running: []
    property var stats: null
    property var weekStats: null
    property var shares: null
    property var history: null
    property var limits: null
    property var questions: null
    property var tasks: null
    property var board: null
    property string folder: ""
    property bool taskForm: false
    property string taskDraft: ""
    property string todoDraft: ""
    property string problem: ""
    property int stamp: 0
    readonly property PortCalls calls: PortCalls {}

    function read() {
        calls.call("A0.runningChats", "list", {}, (answer) => { dashboard.running = answer.chats; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.stats", "summary", { range: "24h" }, (answer) => { dashboard.stats = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.questions", "list", {}, (answer) => { dashboard.questions = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.tasks", "list", {}, (answer) => { dashboard.tasks = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.todos", "list", {}, (answer) => { dashboard.board = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A1.usageLimitStore", "history", {}, (answer) => { dashboard.history = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.chatSession", "runningModels", {}, (answer) => { dashboard.runningModels = answer.chats; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.stats", "summary", { range: "7d" }, (answer) => { dashboard.weekStats = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.chatSession", "usageShares", {}, (answer) => { dashboard.shares = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A1.usageLimitStore", "read", {}, (answer) => { dashboard.limits = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
    }
    function chatUsage(threadId) {
        const modelInfo = runningModels.find((each) => each.threadId === threadId)
        if (modelInfo === undefined || shares === null) return ""
        const provider = shares.providers.find((each) => each.providerId === modelInfo.provider)
        const part = provider === undefined ? undefined : provider.chats.find((each) => each.threadId === threadId)
        return part === undefined ? "" : ` · ${D.partWords(part.share)} of ${modelInfo.provider}'s 5-hour window, ${D.spendWords(part.cost)}`
    }
    onOpened: read()
    Timer {
        interval: 3000
        repeat: true
        running: dashboard.opened
        onTriggered: dashboard.read()
    }

    modal: true
    focus: true
    padding: 0
    width: parent ? parent.width : 900
    height: parent ? parent.height : 700
    x: 0
    y: 0
    background: Rectangle { color: Theme.page }
    contentItem: ColumnLayout {
        spacing: 0
        Accessible.role: Accessible.Dialog
        Accessible.name: "Dashboard"
        RowLayout {
            Layout.fillWidth: true
            Layout.margins: 12
            Label { text: "Dashboard"; color: Theme.t1; font.pixelSize: Theme.title; font.weight: Font.Medium }
            Item { Layout.fillWidth: true }
            SettingRow.Plain { text: "Chats"; onClicked: dashboard.close() }
        }
        Flickable {
            id: scroll
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentWidth: width
            contentHeight: body.implicitHeight
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
            ColumnLayout {
                id: body
                width: scroll.width
                spacing: 0
                SectionTitle { title: "Overview"; hint: "What was spent and used today, the running chats by what they do, and each provider's windows." }
                GridLayout {
                    Layout.fillWidth: true
                    Layout.margins: 14
                    columns: width > 760 ? 5 : 2
                    rowSpacing: 8
                    columnSpacing: 8
                    DashboardTile { title: "Spent in 24 hours"; value: dashboard.stats === null ? "…" : D.dollars(dashboard.stats.totals.cost); note: dashboard.stats === null ? "Reading omp's statistics" : D.requestWords(dashboard.stats.totals.requests) }
                    DashboardTile { title: "Spent in 7 days"; value: dashboard.weekStats === null ? "…" : D.dollars(dashboard.weekStats.totals.cost); note: dashboard.weekStats === null ? "" : D.requestWords(dashboard.weekStats.totals.requests) }
                    DashboardTile { title: "Tokens in 24 hours"; value: dashboard.stats === null ? "…" : D.compact(dashboard.stats.totals.inputTokens + dashboard.stats.totals.cacheReadTokens + dashboard.stats.totals.outputTokens); note: dashboard.stats === null ? "" : D.percent(dashboard.stats.totals.cacheRate) + " from the cache" }
                    DashboardTile { title: "Failed in 24 hours"; value: dashboard.stats === null ? "…" : D.percent(dashboard.stats.totals.errorRate); note: dashboard.stats === null ? "" : dashboard.stats.totals.failed + " of " + D.requestWords(dashboard.stats.totals.requests) }
                    DashboardTile { title: "Chats running"; value: String(dashboard.running.length); note: D.runningSummary(dashboard.running) }
                }
                Repeater {
                    model: dashboard.limits !== null && dashboard.limits.state === "ready" ? dashboard.limits.providers : []
                    delegate: ColumnLayout {
                        id: providerGauge
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.leftMargin: 16
                        Layout.rightMargin: 16
                        Layout.bottomMargin: 8
                        Repeater {
                            model: providerGauge.modelData.windows
                            delegate: ColumnLayout {
                                id: windowGauge
                                required property var modelData
                                Layout.fillWidth: true
                                Label {
                                    Layout.fillWidth: true
                                    text: providerGauge.modelData.providerId + " · " + windowGauge.modelData.label + " · " + Math.round(windowGauge.modelData.usedPercent) + "% used"
                                    color: Theme.t1; font.pixelSize: Theme.small
                                }
                                Rectangle {
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: 6
                                    color: Theme.l2
                                    radius: 3
                                    Rectangle {
                                        width: parent.width * Math.max(0, Math.min(100, windowGauge.modelData.usedPercent)) / 100
                                        height: parent.height
                                        radius: parent.radius
                                        color: Theme.accent
                                    }
                                }
                            }
                        }
                    }
                }
                SectionTitle { title: "Chats"; hint: "Every chat running now: what it does and the model it answers with." }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.bottomMargin: 14
                    spacing: 4
                    Label { visible: dashboard.running.length === 0; text: "No chat is running now."; color: Theme.t3; font.pixelSize: Theme.body }
                    Repeater {
                        model: dashboard.running
                        delegate: RowLayout {
                            required property var modelData
                            Layout.fillWidth: true
                            Accessible.role: Accessible.ListItem
                            Accessible.name: (modelData.title || "New chat") + ", " + (D.STATE_WORDS[modelData.state] || modelData.state)
                            Label { Layout.fillWidth: true; text: modelData.title || "New chat"; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight }
                            Label {
                                text: ((D.STATE_WORDS[modelData.state] || modelData.state)
                                      + (dashboard.runningModels.find((each) => each.threadId === modelData.threadId) === undefined
                                         ? "" : " · " + dashboard.runningModels.find((each) => each.threadId === modelData.threadId).name)
                                      + dashboard.chatUsage(modelData.threadId))
                                color: Theme.t2; font.pixelSize: Theme.small
                            }
                            SettingRow.Plain { text: "Open"; onClicked: dashboard.appSession.openChat(modelData.threadId, modelData.sessionFile || "") }
                        }
                    }
                }
                SectionTitle { title: "Questions"; hint: "Chats omp stopped to ask you something. Answered here, the chat goes on." }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.bottomMargin: 14
                    spacing: 5
                    Label {
                        visible: dashboard.questions !== null && D.openQuestionsIn(dashboard.questions) === 0
                        text: "No chat is stopped waiting for you. When omp stops a chat to ask you, the question shows here and above the chat's message box."
                        color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                    }
                    Repeater {
                        model: dashboard.questions === null ? [] : dashboard.questions.chats.filter((chat) => chat.requests.some((request) => request.method === "ui.ask" || request.method === "ui.form" || request.method === "ui.confirm" || request.method === "ui.select"))
                        delegate: ColumnLayout {
                            id: questionRow
                            required property var modelData
                            Layout.fillWidth: true
                            Label { text: questionRow.modelData.title || "A new chat"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium }
                            Repeater {
                                model: questionRow.modelData.requests.filter((request) => request.method === "ui.ask" || request.method === "ui.form" || request.method === "ui.confirm" || request.method === "ui.select")
                                delegate: AskCard {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    request: modelData
                                    waiting: Math.max(0, D.openQuestionsIn({ chats: [questionRow.modelData] }) - 1)
                                    onAnswered: (answer) => dashboard.calls.call(
                                        "A0.chatSession",
                                        "answer",
                                        { threadId: questionRow.modelData.threadId, id: modelData.id, answer: answer },
                                        () => dashboard.read(),
                                        (words) => dashboard.problem = words,
                                    )
                                }
                            }
                            SettingRow.Plain { text: "Open chat"; onClicked: dashboard.appSession.openChat(questionRow.modelData.threadId, "") }
                        }
                    }
                }
                SectionTitle { title: "Tasks"; hint: "Messages for your chats, sent in this order as each chat is free, after its window resets, or at a time." }
                ColumnLayout {
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16; Layout.bottomMargin: 14; spacing: 4
                    Label {
                        visible: dashboard.tasks !== null && dashboard.tasks.tasks.filter((task) => task.state === "waiting").length === 0 && !dashboard.taskForm
                        text: "No task waits. A task is a message for a chat, sent as soon as the chat is free, after its window resets, or at a time."
                        color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                    }
                    SettingRow.Plain {
                        visible: !dashboard.taskForm
                        text: "New task"
                        onClicked: dashboard.taskForm = true
                    }
                    TextArea {
                        id: taskText
                        visible: dashboard.taskForm
                        Layout.fillWidth: true
                        Layout.preferredHeight: 88
                        placeholderText: "Message"
                        Accessible.name: "Message"
                        text: dashboard.taskDraft
                        onTextChanged: dashboard.taskDraft = text
                    }
                    RowLayout {
                        visible: dashboard.taskForm
                        SettingRow.Plain {
                            filled: true
                            text: "Queue it"
                            enabled: dashboard.taskDraft.trim() !== "" && dashboard.folder !== ""
                            onClicked: dashboard.calls.call(
                                "A0.tasks",
                                "add",
                                { text: dashboard.taskDraft, target: { kind: "new", folder: dashboard.folder }, when: { kind: "free" } },
                                () => { dashboard.taskDraft = ""; dashboard.taskForm = false; dashboard.read() },
                                (words) => dashboard.problem = words,
                            )
                        }
                        SettingRow.Plain { text: "Cancel"; onClicked: { dashboard.taskDraft = ""; dashboard.taskForm = false } }
                    }
                    Repeater {
                        model: dashboard.tasks === null ? [] : dashboard.tasks.tasks
                        delegate: ColumnLayout {
                            required property var modelData
                            Layout.fillWidth: true
                            Label { Layout.fillWidth: true; text: D.taskWords(modelData); color: Theme.t1; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
                            Label {
                                Layout.fillWidth: true
                                text: modelData.state === "waiting"
                                      ? D.targetWords(modelData, dashboard.running) + " · " + D.whenWords(modelData)
                                      : D.taskStatusWords(modelData, dashboard.running)
                                color: modelData.state === "failed" ? Theme.bad : Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                            }
                            RowLayout {
                                visible: modelData.state === "waiting"
                                SettingRow.Plain {
                                    text: "Send now"
                                    enabled: modelData.when.kind !== "free"
                                    onClicked: dashboard.calls.call("A0.tasks", "sendNow", { id: modelData.id }, () => dashboard.read(), (words) => dashboard.problem = words)
                                }
                                SettingRow.Plain {
                                    text: "Move up"
                                    enabled: dashboard.tasks.tasks.filter((task) => task.state === "waiting").findIndex((task) => task.id === modelData.id) > 0
                                    onClicked: {
                                        const pending = dashboard.tasks.tasks.filter((task) => task.state === "waiting")
                                        const at = pending.findIndex((task) => task.id === modelData.id)
                                        if (at > 0) dashboard.calls.call("A0.tasks", "move", { id: modelData.id, before: pending[at - 1].id }, () => dashboard.read(), (words) => dashboard.problem = words)
                                    }
                                }
                                SettingRow.Plain {
                                    text: "Move down"
                                    enabled: dashboard.tasks.tasks.filter((task) => task.state === "waiting").findIndex((task) => task.id === modelData.id) < dashboard.tasks.tasks.filter((task) => task.state === "waiting").length - 1
                                    onClicked: {
                                        const pending = dashboard.tasks.tasks.filter((task) => task.state === "waiting")
                                        const at = pending.findIndex((task) => task.id === modelData.id)
                                        if (at >= 0) dashboard.calls.call("A0.tasks", "move", { id: modelData.id, before: pending[at + 2] ? pending[at + 2].id : null }, () => dashboard.read(), (words) => dashboard.problem = words)
                                    }
                                }
                                SettingRow.Plain {
                                    text: "Remove task"
                                    onClicked: dashboard.calls.call("A0.tasks", "remove", { id: modelData.id }, () => dashboard.read(), (words) => dashboard.problem = words)
                                }
                            }
                            SettingRow.Plain {
                                visible: modelData.state === "sent" && modelData.sentTo !== null
                                text: "Open chat"
                                onClicked: dashboard.appSession.openChat(modelData.sentTo, "")
                            }
                        }
                    }
                }
                SectionTitle { title: "To-do list"; hint: "For you and your chats' agents, kept across chats; each chat keeps its own todos too." }
                ColumnLayout {
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16; Layout.bottomMargin: 14; spacing: 4
                    Label { visible: dashboard.board !== null && dashboard.board.items.length === 0; text: "Nothing to do. Add what's next above; your chats can add to it too."; color: Theme.t3; font.pixelSize: Theme.body }
                    RowLayout {
                        Layout.fillWidth: true
                        TextField {
                            Layout.fillWidth: true
                            placeholderText: "Add a to-do"
                            Accessible.name: "New to-do"
                            text: dashboard.todoDraft
                            onTextChanged: dashboard.todoDraft = text
                        }
                        SettingRow.Plain {
                            filled: true
                            text: "Add"
                            enabled: dashboard.todoDraft.trim() !== ""
                            onClicked: dashboard.calls.call(
                                "A0.todos",
                                "add",
                                { title: dashboard.todoDraft },
                                () => { dashboard.todoDraft = ""; dashboard.read() },
                                (words) => dashboard.problem = words,
                            )
                        }
                    }
                    Repeater {
                        model: dashboard.board === null ? [] : dashboard.board.items
                        delegate: RowLayout {
                            required property var modelData
                            Layout.fillWidth: true
                            CheckBox {
                                checked: modelData.state === "done"
                                Accessible.name: "Done: " + modelData.title
                                onToggled: dashboard.calls.call(
                                    "A0.todos",
                                    "update",
                                    { id: modelData.id, state: checked ? "done" : "open" },
                                    () => dashboard.read(),
                                    (words) => dashboard.problem = words,
                                )
                            }
                            Label {
                                Layout.fillWidth: true
                                text: D.todoWords(modelData) + (modelData.due ? " · " + modelData.due : "")
                                color: modelData.state === "done" || modelData.state === "dropped" ? Theme.t3 : Theme.t1
                                font.pixelSize: Theme.body; wrapMode: Text.Wrap
                            }
                            SettingRow.Plain {
                                visible: modelData.state === "open" || modelData.state === "doing"
                                text: modelData.state === "doing" ? "Stop doing it" : "Start it"
                                onClicked: dashboard.calls.call(
                                    "A0.todos",
                                    "update",
                                    { id: modelData.id, state: modelData.state === "doing" ? "open" : "doing" },
                                    () => dashboard.read(),
                                    (words) => dashboard.problem = words,
                                )
                            }
                            SettingRow.Plain {
                                visible: modelData.chat !== null
                                text: modelData.chat === null ? "" : "Open " + (modelData.chat.title === null ? "its chat" : "“" + modelData.chat.title + "”")
                                onClicked: if (modelData.chat !== null) dashboard.appSession.openChat(modelData.chat.threadId, "")
                            }
                            SettingRow.Plain {
                                text: "Remove"
                                onClicked: dashboard.calls.call("A0.todos", "remove", { id: modelData.id }, () => dashboard.read(), (words) => dashboard.problem = words)
                            }
                        }
                    }
                }
                SectionTitle { title: "Over the day"; hint: "Each window's use over the last day, from the server's readings." }
                Label {
                    visible: dashboard.history === null
                    Layout.fillWidth: true; Layout.leftMargin: 16
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body
                }
                Label {
                    visible: dashboard.history !== null && dashboard.history.windows.filter((window) => window.readings.length >= 2).length === 0
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                    text: "Not enough readings yet: the server reads your accounts every 5 minutes, every minute near a limit."
                    color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                }
                Canvas {
                    id: chart
                    Layout.fillWidth: true
                    Layout.preferredHeight: 160
                    Layout.margins: 16
                    Accessible.role: Accessible.Graphic
                    Accessible.name: "Usage over the last 24 hours"
                    onPaint: {
                        const ctx = getContext("2d")
                        ctx.clearRect(0, 0, width, height)
                        const windows = dashboard.history === null ? [] : dashboard.history.windows.filter((window) => window.readings.length >= 2)
                        if (windows.length === 0) return
                        let first = Number.MAX_VALUE
                        let last = 0
                        for (const window of windows)
                            for (const reading of window.readings) {
                                first = Math.min(first, reading[0])
                                last = Math.max(last, reading[0])
                            }
                        for (let w = 0; w < windows.length; w++) {
                            const window = windows[w]
                            ctx.strokeStyle = `hsl(${(w * 67) % 360}, 60%, 52%)`
                            ctx.lineWidth = 2
                            ctx.beginPath()
                            for (let i = 0; i < window.readings.length; i++) {
                                const reading = window.readings[i]
                                const x = last === first ? width / 2 : 4 + (reading[0] - first) / (last - first) * (width - 8)
                                const y = height - 8 - reading[1] / 100 * (height - 16)
                                if (i === 0) ctx.moveTo(x, y)
                                else ctx.lineTo(x, y)
                            }
                            ctx.stroke()
                        }
                    }
                    Connections { target: dashboard; function onStampChanged() { chart.requestPaint() } }
                }
                SectionTitle { title: "Each chat's part"; hint: "Each provider's 5-hour window, split among the chats that used it." }
                Label {
                    visible: dashboard.shares === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body
                    Layout.leftMargin: 16
                }
                Label {
                    visible: dashboard.shares !== null && dashboard.shares.providers.length === 0
                    text: "Each chat's part shows from the next reading of your accounts."
                    color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap; Layout.leftMargin: 16
                }
                Repeater {
                    model: dashboard.shares === null ? [] : dashboard.shares.providers
                    delegate: ColumnLayout {
                        id: providerRow
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.leftMargin: 16
                        Layout.rightMargin: 16
                        Layout.bottomMargin: 10
                        Label {
                            text: providerRow.modelData.providerId + " · " + Math.round(providerRow.modelData.used) + "% used"
                            color: Theme.t1; font.pixelSize: Theme.body
                        }
                        Canvas {
                            id: shareChart
                            Layout.fillWidth: true
                            Layout.preferredHeight: 12
                            Accessible.role: Accessible.Graphic
                            Accessible.name: providerRow.modelData.providerId + "'s 5-hour window by chat"
                            onPaint: {
                                const ctx = getContext("2d")
                                const used = Math.max(100, providerRow.modelData.used)
                                let x = 0
                                const chats = providerRow.modelData.chats.filter((chat) => chat.share > 0 || chat.cost > 0).slice(0, 8)
                                for (let i = 0; i < chats.length; i++) {
                                    const part = chats[i].share / used * width
                                    ctx.fillStyle = `hsl(${(i * 67) % 360}, 60%, 52%)`
                                    ctx.fillRect(x, 0, part, height)
                                    x += part
                                }
                                ctx.fillStyle = "#777777"
                                ctx.fillRect(x, 0, providerRow.modelData.outside / used * width, height)
                            }
                            Connections { target: dashboard; function onStampChanged() { shareChart.requestPaint() } }
                        }
                        Repeater {
                            model: providerRow.modelData.chats.filter((chat) => chat.share > 0 || chat.cost > 0).slice(0, 8)
                            delegate: RowLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                Label {
                                    Layout.fillWidth: true
                                    text: dashboard.running.find((chat) => chat.threadId === modelData.threadId)?.title
                                          ?? "A chat (" + modelData.threadId.slice(0, 8) + ")"
                                    color: Theme.t1; font.pixelSize: Theme.small; elide: Text.ElideRight
                                }
                                Label { text: D.partWords(modelData.share); color: Theme.t2; font.pixelSize: Theme.small }
                                Label { text: D.spendWords(modelData.cost); color: Theme.t3; font.pixelSize: Theme.small }
                            }
                        }
                    }
                }
                Label { visible: dashboard.problem !== ""; Layout.fillWidth: true; Layout.margins: 16; text: dashboard.problem; color: Theme.bad; font.pixelSize: Theme.body; wrapMode: Text.Wrap; Accessible.role: Accessible.AlertMessage }
                Item { Layout.preferredHeight: 12 }
            }
        }
    }

    component SectionTitle: ColumnLayout {
        property string title
        property string hint
        Layout.fillWidth: true
        Layout.topMargin: 10
        Layout.leftMargin: 16
        Layout.rightMargin: 16
        spacing: 2
        Label { text: parent.title; color: Theme.t1; font.pixelSize: Theme.px(15); font.weight: Font.Medium }
        Label { Layout.fillWidth: true; text: parent.hint; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
        Rectangle { Layout.fillWidth: true; Layout.topMargin: 8; implicitHeight: 1; color: Theme.l2 }
    }

    component DashboardTile: Rectangle {
        property string title
        property string value
        property string note
        Layout.fillWidth: true
        implicitHeight: tileColumn.implicitHeight + 20
        radius: Theme.radius(8)
        color: Theme.panel
        border.color: Theme.l2
        ColumnLayout {
            id: tileColumn
            anchors.fill: parent
            anchors.margins: 10
            spacing: 2
            Label { text: parent.parent.title; color: Theme.t3; font.pixelSize: Theme.small }
            Label { text: parent.parent.value; color: Theme.t1; font.pixelSize: Theme.px(20); font.weight: Font.Medium }
            Label { visible: parent.parent.note !== ""; text: parent.parent.note; color: Theme.t3; font.pixelSize: Theme.small; elide: Text.ElideRight }
        }
    }
}
