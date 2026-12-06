import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "dashboard.mjs" as D

// Dashboard: overview, chats, questions, tasks, to-dos and usage, read from the same server ports as the web page.
Item {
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
    property string taskWhen: "free"
    property string taskAt: ""
    property string taskTarget: ""
    property string editingTask: ""
    property string todoDraft: ""
    property string editingTodo: ""
    property string todoShow: "open"
    property string todoSearch: ""
    property string todoList: "To do"
    /** The palette's Add a to-do (`typing`) and Open the to-do list: the dashboard at its to-do list. */
    function openTodos(typing) {
        todoShow = "open"
        showTab("todo")
        if (typing) Qt.callLater(() => newTodo.forceActiveFocus())
    }
    property string activeTab: "overview"
    property var workThreads: null
    function showTab(id) {
        activeTab = id
        const positions = {
            overview: overviewSection.y,
            workbench: briefingSection.y,
            chats: chatsSection.y,
            tasks: tasksSection.y,
            usage: usageSection.y,
            statistics: statisticsSection.y,
            todo: todoSection.y
        }
        scroll.contentY = Math.max(0, positions[id] === undefined ? 0 : positions[id] - 8)
    }
    property string todoEditTitle: ""
    property string problem: ""
    property int stamp: 0
    property var usageRules: null
    property var usageQueue: null
    property var usageActivity: null
    property var usagePace: null
    property string statsRange: "7d"
    signal workbenchWanted()
    property var statsDetail: null
    property var usageScopes: null
    property bool activityAll: false
    property var ruleDraft: null
    property string ruleName: ""
    property string ruleFiveHour: "85"
    property bool ruleForm: false
    property string todoEditNotes: ""
    property string todoEditList: ""
    property string todoEditDue: ""
    property string todoEditState: "open"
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
        calls.call("A1.usageLimitStore", "pace", {}, (answer) => { dashboard.usagePace = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.chatSession", "usageRules", {}, (answer) => { dashboard.usageRules = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.chatSession", "usageRuleScopes", {}, (answer) => { dashboard.usageScopes = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.chatSession", "usageQueue", {}, (answer) => { dashboard.usageQueue = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.chatSession", "usageActivity", {}, (answer) => { dashboard.usageActivity = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.workThreads", "list", {}, (answer) => { dashboard.workThreads = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
    }
    function readStatsDetail() {
        calls.call("A0.stats", "summary", { range: dashboard.statsRange }, (answer) => { dashboard.statsDetail = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
    }
    function ruleScopeWords(rule) {
        const scope = usageScopes === null ? null : usageScopes.scopes.find((each) => each.id === rule.id)
        return D.usageScopeWords(rule, scope || { everyChat: false, provider: null })
    }
    function editRule(rule) {
        ruleDraft = rule === null ? null : JSON.parse(JSON.stringify(rule))
        ruleName = rule === null ? "Day hours" : rule.name
        ruleFiveHour = rule === null || rule.fiveHourAt === null ? "85" : String(rule.fiveHourAt)
        ruleForm = true
    }
    function saveRule() {
        const percent = ruleFiveHour.trim() === "" ? null : D.percentOf(ruleFiveHour)
        if (ruleFiveHour.trim() !== "" && percent === null) {
            problem = "A percent is a whole number from 1 to 100."
            return
        }
        if (ruleName.trim() === "") {
            problem = "Give the rule a name."
            return
        }
        const adding = ruleDraft === null
        const rule = adding
            ? { id: Qt.createUuid(), name: ruleName.trim(), chats: [], fiveHourAt: percent, weeklyAt: null, paceAt: null, hours: null, enabled: true }
            : JSON.parse(JSON.stringify(ruleDraft))
        rule.name = ruleName.trim()
        rule.fiveHourAt = percent
        if (rule.fiveHourAt === null && rule.weeklyAt === null && rule.paceAt === null && rule.hours === null) {
            problem = "Turn on at least one condition."
            return
        }
        calls.call("A0.chatSession", "setUsageRule", rule, () => {
            if (adding) calls.call("A0.chatSession", "setUsageRuleScope", { id: rule.id, everyChat: true, provider: null }, () => { ruleDraft = null; ruleForm = false; read() }, (words) => problem = words)
            else { ruleDraft = null; ruleForm = false; read() }
        }, (words) => problem = words)
    }
    function chatUsage(threadId) {
        const modelInfo = runningModels.find((each) => each.threadId === threadId)
        if (modelInfo === undefined || shares === null) return ""
        const provider = shares.providers.find((each) => each.providerId === modelInfo.provider)
        const part = provider === undefined ? undefined : provider.chats.find((each) => each.threadId === threadId)
        return part === undefined ? "" : ` · ${D.partWords(part.share)} of ${modelInfo.provider}'s 5-hour window, ${D.spendWords(part.cost)}`
    }
    Component.onCompleted: { read(); readStatsDetail() }
    Timer {
        interval: 3000
        repeat: true
        running: dashboard.visible
        onTriggered: dashboard.read()
    }
    anchors.fill: parent
    Rectangle { anchors.fill: parent; color: Theme.panel }
    ColumnLayout {
        anchors.fill: parent
        spacing: 0
        RowLayout {
            Layout.fillWidth: true
            Layout.preferredHeight: 44
            Layout.maximumHeight: 44
            spacing: 8
            Label { text: "Dashboard"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium; leftPadding: 8 }
            Flickable {
                Layout.fillWidth: true
                Layout.fillHeight: true
                contentWidth: tabRow.implicitWidth
                contentHeight: height
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                RowLayout {
                    id: tabRow
                    height: parent.height
                    spacing: 4
                    Repeater {
                        model: [
                            { id: "overview", label: "Overview" },
                            { id: "workbench", label: "Workbench" },
                            { id: "chats", label: "Chats" },
                            { id: "tasks", label: "Tasks" },
                            { id: "usage", label: "Usage" },
                            { id: "statistics", label: "Statistics" },
                            { id: "todo", label: "To do" }
                        ]
                        delegate: AppButton {
                            required property var modelData
                            text: modelData.label
                            size: "sm"
                            variant: dashboard.activeTab === modelData.id ? "secondary" : "ghost"
                            onClicked: dashboard.showTab(modelData.id)
                        }
                    }
                }
            }
        }
        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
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
                SectionTitle { id: overviewSection; title: "Overview"; hint: "What was spent and used today, the running chats by what they do, and each provider's windows." }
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
                SectionTitle { id: briefingSection; title: "Briefing"; hint: "Each morning at 9:00: what needs you, what is in progress, what was done and what went quiet, in every chat; each title opens its thread." }
                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.bottomMargin: 14
                    text: dashboard.workThreads === null ? "Reading the briefing…" : dashboard.workThreads.briefing === null ? "No briefing yet: the first is written at 9:00 in the morning, server time." : "Written " + Qt.formatDateTime(new Date(dashboard.workThreads.briefing.at), "ddd MMM d, h:mm AP") + "\n" + dashboard.workThreads.briefing.text
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
                SectionTitle { title: "Workbench"; hint: "Every chat's threads, one per plan, feature, bug or question: pick one to read it, answer its questions and write in it." }
                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.bottomMargin: 14
                    text: dashboard.workThreads === null ? "Reading the threads…" : dashboard.workThreads.threads.length === 0 ? "No open threads." : dashboard.workThreads.threads.map((thread) => thread.title + " · " + (thread.owner === null ? "No chat" : (dashboard.running.find((chat) => chat.threadId === thread.owner)?.title || "A chat"))).join("\n")
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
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
                SectionTitle { id: chatsSection; title: "Chats"; hint: "Every chat running now: what it does, the model it answers with, and its part of its window." }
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
                SectionTitle { id: tasksSection; title: "Tasks"; hint: "Messages for your chats, sent in this order as each chat is free, after its window resets, or at a time." }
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
                        onClicked: {
                            dashboard.taskDraft = ""
                            dashboard.editingTask = ""
                            dashboard.taskWhen = "free"
                            dashboard.taskAt = Qt.formatDateTime(new Date(Date.now() + 3600000), "yyyy-MM-ddTHH:mm")
                            dashboard.taskTarget = D.taskChoices(dashboard.running)[0]?.value || ""
                            dashboard.taskForm = true
                        }
                    }
                    TextArea {
                        visible: dashboard.taskForm
                        Layout.fillWidth: true
                        Layout.preferredHeight: 88
                        placeholderText: "Message"
                        Accessible.name: "Message"
                        text: dashboard.taskDraft
                        onTextChanged: dashboard.taskDraft = text
                    }
                    AppSelect {
                        visible: dashboard.taskForm && dashboard.editingTask === ""
                        Layout.fillWidth: true
                        model: D.taskChoices(dashboard.running)
                        textRole: "label"
                        valueRole: "value"
                        currentValue: dashboard.taskTarget
                        Accessible.name: "Chat"
                        onActivated: dashboard.taskTarget = currentValue
                    }
                    AppSelect {
                        visible: dashboard.taskForm
                        Layout.fillWidth: true
                        model: ["As soon as the chat is free", "After its window resets", "At a time"]
                        currentIndex: dashboard.taskWhen === "reset" ? 1 : dashboard.taskWhen === "at" ? 2 : 0
                        Accessible.name: "When"
                        onActivated: dashboard.taskWhen = index === 1 ? "reset" : index === 2 ? "at" : "free"
                    }
                    TextField {
                        visible: dashboard.taskForm && dashboard.taskWhen === "at"
                        Layout.fillWidth: true
                        placeholderText: "YYYY-MM-DDTHH:mm"
                        Accessible.name: "Time"
                        text: dashboard.taskAt
                        onTextChanged: dashboard.taskAt = text
                    }
                    Label {
                        visible: dashboard.taskForm && dashboard.taskWhen === "reset" && dashboard.taskTarget.startsWith("new:")
                        text: "A new chat has no window to reset; this task goes as soon as it is free."
                        color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                    }
                    RowLayout {
                        visible: dashboard.taskForm
                        SettingRow.Plain {
                            filled: true
                            text: dashboard.editingTask === "" ? "Queue it" : "Save task"
                            enabled: dashboard.taskDraft.trim() !== ""
                                      && (dashboard.editingTask !== "" || dashboard.taskTarget !== "")
                                      && (dashboard.taskWhen !== "at" || Number.isFinite(Date.parse(dashboard.taskAt)))
                            onClicked: {
                                const when = dashboard.taskWhen === "at"
                                    ? { kind: "at", at: Date.parse(dashboard.taskAt) }
                                    : { kind: dashboard.taskWhen === "reset" && !dashboard.taskTarget.startsWith("new:") ? "reset" : "free" }
                                if (dashboard.editingTask !== "") {
                                    dashboard.calls.call("A0.tasks", "update", { id: dashboard.editingTask, text: dashboard.taskDraft.trim(), when: when },
                                        () => { dashboard.taskDraft = ""; dashboard.editingTask = ""; dashboard.taskForm = false; dashboard.read() },
                                        (words) => dashboard.problem = words)
                                } else {
                                    const target = dashboard.taskTarget.startsWith("new:")
                                        ? { kind: "new", folder: dashboard.taskTarget.slice(4) }
                                        : { kind: "chat", threadId: dashboard.taskTarget.slice(5) }
                                    const choice = D.taskChoices(dashboard.running).find((each) => each.value === dashboard.taskTarget)
                                    dashboard.calls.call("A0.tasks", "add", { text: dashboard.taskDraft.trim(), target: target, label: choice ? choice.name : "", when: when },
                                        () => { dashboard.taskDraft = ""; dashboard.taskForm = false; dashboard.read() },
                                        (words) => dashboard.problem = words)
                                }
                            }
                        }
                        SettingRow.Plain {
                            text: "Cancel"
                            onClicked: { dashboard.taskDraft = ""; dashboard.editingTask = ""; dashboard.taskForm = false }
                        }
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
                                    text: "Edit task"
                                    onClicked: {
                                        dashboard.editingTask = modelData.id
                                        dashboard.taskDraft = modelData.text
                                        dashboard.taskWhen = modelData.when.kind
                                        dashboard.taskAt = Qt.formatDateTime(new Date(modelData.when.kind === "at" ? modelData.when.at : modelData.after || Date.now() + 3600000), "yyyy-MM-ddTHH:mm")
                                        dashboard.taskForm = true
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
                SectionTitle { id: todoSection; title: "To-do list"; hint: "For you and your chats' agents, kept across chats; each chat keeps its own todos too." }
                ColumnLayout {
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16; Layout.bottomMargin: 14; spacing: 4
                    Label { visible: dashboard.board !== null && dashboard.board.items.length === 0; text: "Nothing to do. Add what's next above; your chats can add to it too."; color: Theme.t3; font.pixelSize: Theme.body }
                    RowLayout {
                        Layout.fillWidth: true
                        TextField {
                            id: newTodo
                            Layout.fillWidth: true
                            placeholderText: "Add a to-do"
                            Accessible.name: "New to-do"
                            text: dashboard.todoDraft
                            onTextChanged: dashboard.todoDraft = text
                        }
                        TextField {
                            Layout.preferredWidth: 120
                            placeholderText: "To the list"
                            Accessible.name: "To the list"
                            text: dashboard.todoList
                            onTextChanged: dashboard.todoList = text
                        }
                        SettingRow.Plain {
                            filled: true
                            text: "Add"
                            enabled: dashboard.todoDraft.trim() !== ""
                            onClicked: dashboard.calls.call(
                                "A0.todos",
                                "add",
                                { title: dashboard.todoDraft, list: dashboard.todoList.trim() === "" ? "To do" : dashboard.todoList.trim() },
                                () => { dashboard.todoDraft = ""; dashboard.read() },
                                (words) => dashboard.problem = words,
                            )
                        }
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        AppButton { size: "xs"; variant: dashboard.todoShow === "open" ? "secondary" : "ghost"; text: "To do"; onClicked: dashboard.todoShow = "open" }
                        AppButton { size: "xs"; variant: dashboard.todoShow === "done" ? "secondary" : "ghost"; text: "Done"; onClicked: dashboard.todoShow = "done" }
                        AppButton { size: "xs"; variant: dashboard.todoShow === "all" ? "secondary" : "ghost"; text: "All"; onClicked: dashboard.todoShow = "all" }
                        TextField {
                            Layout.fillWidth: true
                            Layout.preferredHeight: 28
                            placeholderText: "Search"
                            Accessible.name: "Search the list"
                            text: dashboard.todoSearch
                            onTextChanged: dashboard.todoSearch = text
                        }
                        Label {
                            text: String(dashboard.board === null ? 0 : dashboard.board.items.filter((item) => item.state === "open" || item.state === "doing").length) + " to do"
                            color: Theme.t3
                            font.pixelSize: Theme.small
                        }
                    }
                    Repeater {
                        model: dashboard.board === null ? [] : dashboard.board.items.filter((item) =>
                            D.showsTodo(dashboard.todoShow, item.state)
                            && (dashboard.todoSearch.trim() === ""
                                || item.title.toLowerCase().indexOf(dashboard.todoSearch.trim().toLowerCase()) !== -1
                                || item.notes.toLowerCase().indexOf(dashboard.todoSearch.trim().toLowerCase()) !== -1
                                || item.list.toLowerCase().indexOf(dashboard.todoSearch.trim().toLowerCase()) !== -1))
                        delegate: ColumnLayout {
                            required property var modelData
                            Layout.fillWidth: true
                            CheckBox {
                                visible: dashboard.editingTodo !== modelData.id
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
                            TextField {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                text: dashboard.editingTodo === modelData.id ? dashboard.todoEditTitle : modelData.title
                                Accessible.name: "To-do title"
                                onTextChanged: if (dashboard.editingTodo === modelData.id) dashboard.todoEditTitle = text
                            }
                            TextArea {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                Layout.preferredHeight: 72
                                placeholderText: "Notes"
                                Accessible.name: "Notes"
                                text: dashboard.todoEditNotes
                                onTextChanged: dashboard.todoEditNotes = text
                            }
                            TextField {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                placeholderText: "List"
                                Accessible.name: "List"
                                text: dashboard.todoEditList
                                onTextChanged: dashboard.todoEditList = text
                            }
                            TextField {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                placeholderText: "Due (YYYY-MM-DD)"
                                Accessible.name: "Due"
                                text: dashboard.todoEditDue
                                onTextChanged: dashboard.todoEditDue = text
                            }
                            AppSelect {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                model: ["To do", "Doing", "Done", "Dropped"]
                                currentIndex: dashboard.todoEditState === "doing" ? 1 : dashboard.todoEditState === "done" ? 2 : dashboard.todoEditState === "dropped" ? 3 : 0
                                Accessible.name: "Where it stands"
                                onActivated: dashboard.todoEditState = ["open", "doing", "done", "dropped"][index]
                            }
                            Label {
                                visible: dashboard.editingTodo !== modelData.id
                                Layout.fillWidth: true
                                text: D.todoWords(modelData) + (modelData.due ? " · " + modelData.due : "")
                                color: modelData.state === "done" || modelData.state === "dropped" ? Theme.t3 : Theme.t1
                                font.pixelSize: Theme.body; wrapMode: Text.Wrap
                            }
                            SettingRow.Plain {
                                visible: dashboard.editingTodo === modelData.id
                                text: "Save"
                                onClicked: dashboard.calls.call("A0.todos", "update", { id: modelData.id, title: dashboard.todoEditTitle.trim(), notes: dashboard.todoEditNotes, list: dashboard.todoEditList.trim() === "" ? "To do" : dashboard.todoEditList.trim(), due: dashboard.todoEditDue.trim() === "" ? null : dashboard.todoEditDue.trim(), state: dashboard.todoEditState }, () => { dashboard.editingTodo = ""; dashboard.read() }, (words) => dashboard.problem = words)
                            }
                            SettingRow.Plain {
                                visible: dashboard.editingTodo === modelData.id
                                text: "Cancel"
                                onClicked: dashboard.editingTodo = ""
                            }
                            SettingRow.Plain {
                                visible: dashboard.editingTodo !== modelData.id
                                text: "Edit"
                                onClicked: {
                                    dashboard.editingTodo = modelData.id
                                    dashboard.todoEditTitle = modelData.title
                                    dashboard.todoEditNotes = modelData.notes
                                    dashboard.todoEditList = modelData.list
                                    dashboard.todoEditDue = modelData.due || ""
                                    dashboard.todoEditState = modelData.state
                                }
                            }
                            SettingRow.Plain {
                                visible: dashboard.editingTodo !== modelData.id
                                text: "Move up"
                                enabled: dashboard.board.items.findIndex((item) => item.id === modelData.id) > 0
                                onClicked: {
                                    const at = dashboard.board.items.findIndex((item) => item.id === modelData.id)
                                    if (at > 0) dashboard.calls.call("A0.todos", "move", { id: modelData.id, before: dashboard.board.items[at - 1].id }, () => dashboard.read(), (words) => dashboard.problem = words)
                                }
                            }
                            SettingRow.Plain {
                                visible: dashboard.editingTodo !== modelData.id
                                text: "Move down"
                                enabled: dashboard.board.items.findIndex((item) => item.id === modelData.id) < dashboard.board.items.length - 1
                                onClicked: {
                                    const at = dashboard.board.items.findIndex((item) => item.id === modelData.id)
                                    if (at >= 0) dashboard.calls.call("A0.todos", "move", { id: modelData.id, before: dashboard.board.items[at + 2] ? dashboard.board.items[at + 2].id : null }, () => dashboard.read(), (words) => dashboard.problem = words)
                                }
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
                SectionTitle { id: usageSection; title: "Usage"; hint: "Your accounts' windows as omp reports them." }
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
                SectionTitle { title: "Pace"; hint: "From the server's readings of the last hour." }
                Label {
                    visible: dashboard.usagePace === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                }
                Repeater {
                    model: dashboard.usagePace === null ? [] : dashboard.usagePace.windows
                    delegate: Label {
                        required property var modelData
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        text: modelData.providerId + " · " + modelData.label + " · " + D.usagePaceWords(modelData)
                        color: Theme.t1; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                    }
                }
                SectionTitle { title: "Rules"; hint: "Pause chats while a condition holds, and continue them once none does." }
                Label {
                    visible: dashboard.usageRules === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                }
                Label {
                    visible: dashboard.usageRules !== null && dashboard.usageRules.rules.length === 0
                    text: "No rules yet. A rule pauses the chats you pick, or every chat on a provider, while a condition holds: a window's use, the pace, or the hours of the day."
                    color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                    Layout.leftMargin: 16; Layout.rightMargin: 16
                }
                ColumnLayout {
                    visible: dashboard.ruleForm
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                    TextField {
                        Layout.fillWidth: true
                        placeholderText: "Name"
                        Accessible.name: "Name"
                        text: dashboard.ruleName
                        onTextChanged: dashboard.ruleName = text
                    }
                    TextField {
                        Layout.fillWidth: true
                        placeholderText: "5-hour window percent (1 to 100)"
                        Accessible.name: "5-hour window percent"
                        text: dashboard.ruleFiveHour
                        onTextChanged: dashboard.ruleFiveHour = text
                    }
                    Label { text: dashboard.ruleDraft === null ? "This rule pauses every chat while its 5-hour window reaches this percent." : "Change the rule's name and 5-hour threshold; its other conditions and chat scope stay as they are."; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                    RowLayout {
                        SettingRow.Plain { filled: true; text: "Save rule"; onClicked: dashboard.saveRule() }
                        SettingRow.Plain { text: "Cancel"; onClicked: { dashboard.ruleForm = false; dashboard.ruleDraft = null } }
                    }
                }
                SettingRow.Plain {
                    visible: !dashboard.ruleForm
                    text: "New rule"
                    onClicked: dashboard.editRule(null)
                }
                Repeater {
                    model: dashboard.usageRules === null ? [] : dashboard.usageRules.rules
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        Label {
                            Layout.fillWidth: true
                            text: modelData.rule.name + "\n" + D.usageConditionWords(modelData.rule) + "\n"
                                  + dashboard.ruleScopeWords(modelData.rule)
                                  + (modelData.held.length > 0 ? " · holding " + modelData.held.length + " now" : "")
                            color: Theme.t1; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                        }
                        SettingRow.Plain { text: "Edit"; onClicked: dashboard.editRule(modelData.rule) }
                        CheckBox {
                            checked: modelData.rule.enabled
                            Accessible.name: modelData.rule.name + " on"
                            onToggled: {
                                const rule = JSON.parse(JSON.stringify(modelData.rule))
                                rule.enabled = checked
                                dashboard.calls.call("A0.chatSession", "setUsageRule", rule, () => dashboard.read(), (words) => dashboard.problem = words)
                            }
                        }
                        SettingRow.Plain {
                            text: "Remove"
                            onClicked: dashboard.calls.call("A0.chatSession", "removeUsageRule", { id: modelData.rule.id }, () => dashboard.read(), (words) => dashboard.problem = words)
                        }
                    }
                }
                Label { visible: dashboard.usageRules !== null; text: dashboard.usageRules === null ? "" : "Hours are the server's time (" + dashboard.usageRules.timeZone + ")."; color: Theme.t3; font.pixelSize: Theme.small; Layout.leftMargin: 16 }
                SectionTitle { title: "Queue"; hint: "The chats the rules hold, in the order they continue." }
                Label {
                    visible: dashboard.usageQueue === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                }
                Label {
                    visible: dashboard.usageQueue !== null && dashboard.usageQueue.chats.length === 0
                    text: "No chat is held: every chat a rule lists runs as you left it."
                    color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                }
                Repeater {
                    model: dashboard.usageQueue === null ? [] : dashboard.usageQueue.chats
                    delegate: RowLayout {
                        required property var modelData
                        required property int index
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        Label {
                            Layout.fillWidth: true
                            text: (dashboard.running.find((chat) => chat.threadId === modelData.id)?.title
                                  || "A chat (" + modelData.id.slice(0, 8) + ")")
                                  + " · " + D.usageHoldWords(modelData.hold, dashboard.usageRules === null ? [] : dashboard.usageRules.rules.map((entry) => entry.rule), Date.now())
                                  + (modelData.hold.since === undefined ? "" : "\n" + D.usageCacheWords(modelData.hold.since, Date.now()))
                                  + (modelData.continuesAt === null ? "" : "\nContinues at " + D.usageWhenWords(modelData.continuesAt, Date.now()))
                            color: Theme.t1; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                        }
                        SettingRow.Plain {
                            text: "Move up"
                            enabled: index > 0
                            onClicked: {
                                const ids = dashboard.usageQueue.chats.map((chat) => chat.id)
                                const taken = ids.splice(index, 1)[0]
                                ids.splice(index - 1, 0, taken)
                                dashboard.calls.call("A0.chatSession", "orderUsageQueue", { threadIds: ids }, () => dashboard.read(), (words) => dashboard.problem = words)
                            }
                        }
                        SettingRow.Plain {
                            text: "Move down"
                            enabled: index < dashboard.usageQueue.chats.length - 1
                            onClicked: {
                                const ids = dashboard.usageQueue.chats.map((chat) => chat.id)
                                const taken = ids.splice(index, 1)[0]
                                ids.splice(index + 1, 0, taken)
                                dashboard.calls.call("A0.chatSession", "orderUsageQueue", { threadIds: ids }, () => dashboard.read(), (words) => dashboard.problem = words)
                            }
                        }
                        SettingRow.Plain {
                            text: "Continue now"
                            onClicked: dashboard.calls.call("A0.chatSession", "continueHeld", { threadId: modelData.id }, () => dashboard.read(), (words) => dashboard.problem = words)
                        }
                        SettingRow.Plain {
                            text: "Skip"
                            onClicked: dashboard.calls.call("A0.chatSession", "skipHeld", { threadId: modelData.id }, () => dashboard.read(), (words) => dashboard.problem = words)
                        }
                    }
                }
                Label {
                    visible: dashboard.usageQueue !== null && dashboard.usageQueue.chats.length > 0
                    text: "Chats continue in this order, one at a time, three minutes apart. Skip leaves a chat paused for you to resume."
                    color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap; Layout.leftMargin: 16
                }
                SectionTitle { title: "Activity"; hint: "What the rules did, newest first." }
                Label {
                    visible: dashboard.usageActivity === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                }
                Label {
                    visible: dashboard.usageActivity !== null && dashboard.usageActivity.entries.length === 0
                    text: "No activity yet."; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                }
                Repeater {
                    model: dashboard.usageActivity === null ? [] : dashboard.activityAll ? dashboard.usageActivity.entries : dashboard.usageActivity.entries.slice(0, 20)
                    delegate: Label {
                        required property var modelData
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        text: D.usageWhenWords(modelData.at, Date.now()) + " · " + D.usageActivityWords(modelData) + " · "
                              + (dashboard.running.find((chat) => chat.threadId === modelData.id)?.title
                                 || "A chat (" + modelData.id.slice(0, 8) + ")")
                              + (modelData.reason === null ? "" : " · " + D.usageReasonWords(modelData.reason))
                        color: Theme.t2; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                    }
                }
                SettingRow.Plain {
                    visible: dashboard.usageActivity !== null && !dashboard.activityAll && dashboard.usageActivity.entries.length > 20
                    text: dashboard.usageActivity === null ? "" : "Show all " + dashboard.usageActivity.entries.length
                    onClicked: dashboard.activityAll = true
                }
                SectionTitle { id: statisticsSection; title: "Statistics"; hint: "omp's own statistics, as /stats shows them: in brief here; the full page adds tools, errors and traces." }
                AppSelect {
                    Layout.leftMargin: 16; Layout.rightMargin: 16
                    model: ["24 hours", "7 days", "30 days"]
                    currentIndex: dashboard.statsRange === "24h" ? 0 : dashboard.statsRange === "30d" ? 2 : 1
                    Accessible.name: "Over the last"
                    onActivated: {
                        dashboard.statsRange = index === 0 ? "24h" : index === 2 ? "30d" : "7d"
                        dashboard.statsDetail = null
                        dashboard.readStatsDetail()
                    }
                }
                Label {
                    visible: dashboard.statsDetail === null
                    text: "Reading omp's statistics… The first time, omp reads every chat: it can take a minute."
                    color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                    Layout.leftMargin: 16; Layout.rightMargin: 16
                }
                GridLayout {
                    visible: dashboard.statsDetail !== null
                    Layout.fillWidth: true; Layout.leftMargin: 14; Layout.rightMargin: 14
                    columns: width > 700 ? 3 : 2
                    DashboardTile { title: "Requests"; value: dashboard.statsDetail === null ? "…" : D.requestWords(dashboard.statsDetail.totals.requests); note: "" }
                    DashboardTile { title: "Cost"; value: dashboard.statsDetail === null ? "…" : D.dollars(dashboard.statsDetail.totals.cost); note: "" }
                    DashboardTile { title: "Tokens in / out"; value: dashboard.statsDetail === null ? "…" : D.compact(dashboard.statsDetail.totals.inputTokens + dashboard.statsDetail.totals.cacheReadTokens) + " / " + D.compact(dashboard.statsDetail.totals.outputTokens); note: "" }
                    DashboardTile { title: "Read from the cache"; value: dashboard.statsDetail === null ? "…" : D.percent(dashboard.statsDetail.totals.cacheRate); note: "" }
                    DashboardTile { title: "Failed"; value: dashboard.statsDetail === null ? "…" : D.percent(dashboard.statsDetail.totals.errorRate); note: "" }
                    DashboardTile { title: "A reply takes"; value: dashboard.statsDetail === null ? "…" : D.durationWords(dashboard.statsDetail.totals.averageDuration); note: "" }
                }
                Canvas {
                    id: statsChart
                    visible: dashboard.statsDetail !== null && dashboard.statsDetail.buckets.length > 0
                    Layout.fillWidth: true; Layout.preferredHeight: 150; Layout.leftMargin: 16; Layout.rightMargin: 16
                    Accessible.role: Accessible.Graphic
                    Accessible.name: "Cost per " + (dashboard.statsRange === "24h" ? "hour" : "day")
                    onPaint: {
                        const ctx = getContext("2d")
                        ctx.clearRect(0, 0, width, height)
                        if (dashboard.statsDetail === null || dashboard.statsDetail.buckets.length === 0) return
                        let highest = 0
                        for (const bucket of dashboard.statsDetail.buckets) highest = Math.max(highest, bucket.cost)
                        if (highest <= 0) return
                        const buckets = dashboard.statsDetail.buckets
                        const gap = 2
                        const barWidth = Math.max(1, (width - gap * (buckets.length - 1)) / buckets.length)
                        ctx.fillStyle = Theme.accent
                        for (let i = 0; i < buckets.length; i++) {
                            const barHeight = buckets[i].cost / highest * (height - 8)
                            ctx.fillRect(i * (barWidth + gap), height - barHeight, barWidth, barHeight)
                        }
                    }
                    Connections { target: dashboard; function onStampChanged() { statsChart.requestPaint() } }
                }
                Label {
                    visible: dashboard.statsDetail !== null && dashboard.statsDetail.buckets.length > 0
                    text: dashboard.statsRange === "30d" || dashboard.statsRange === "7d" ? "Cost per day, the days from midnight UTC, as omp counts them." : "Cost per hour."
                    color: Theme.t3; font.pixelSize: Theme.small; Layout.leftMargin: 16
                }
                Label {
                    visible: dashboard.statsDetail !== null && dashboard.statsDetail.buckets.length === 0
                    text: "No statistics yet."; color: Theme.t3; font.pixelSize: Theme.small; Layout.leftMargin: 16
                }
                Repeater {
                    model: dashboard.statsDetail === null ? [] : dashboard.statsDetail.buckets
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        Label { Layout.fillWidth: true; text: Qt.formatDateTime(new Date(modelData.at), dashboard.statsRange === "24h" ? "HH:mm" : "ddd d MMM"); color: Theme.t2; font.pixelSize: Theme.small }
                        Label { text: D.requestWords(modelData.requests); color: Theme.t3; font.pixelSize: Theme.small }
                        Label { text: D.dollars(modelData.cost); color: Theme.t1; font.pixelSize: Theme.small }
                    }
                }
                Repeater {
                    model: dashboard.statsDetail === null ? [] : dashboard.statsDetail.models
                    delegate: RowLayout {
                        required property var modelData
                        required property int index
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        Label { Layout.fillWidth: true; text: modelData.model + " · " + modelData.provider; color: Theme.t1; font.pixelSize: Theme.small; elide: Text.ElideRight }
                        Label { text: D.requestWords(modelData.requests); color: Theme.t2; font.pixelSize: Theme.small }
                        Label { text: D.dollars(modelData.cost); color: Theme.t1; font.pixelSize: Theme.small }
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
