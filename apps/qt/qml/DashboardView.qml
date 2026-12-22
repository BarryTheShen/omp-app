import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "dashboard.mjs" as D
import "threads.mjs" as T

// Dashboard: overview, chats, questions, tasks, to-dos and usage, read from the same server ports as the web page.
Item {
    id: dashboard
    objectName: "dashboard"
    property var appSession
    property var runningModels: []
    property var running: []
    property bool runningReady: false
    property var stats: null
    property var weekStats: null
    property var shares: null
    property var history: null
    property var limits: null
    property var questions: null
    property var tasks: null
    property var board: null
    property var todoMirror: null
    property bool mirrorOpen: false
    property string mirrorAddress: "http://127.0.0.1:6806"
    property string mirrorToken: ""
    property string mirrorTarget: ""
    property bool mirrorSaving: false
    property string folder: ""
    property bool taskForm: false
    property string taskDraft: ""
    property string taskWhen: "free"
    property string taskAt: ""
    property string taskTarget: ""
    property string editingTask: ""
    property string taskProblem: ""
    property bool taskSaving: false
    property string todoDraft: ""
    property string editingTodo: ""
    property string todoShow: "open"
    property string todoSearch: ""
    property string todoList: "To do"
    /** The list's changes, newest first (`A0.todos.history`), as the web's list shows them under its items. */
    property var todoChanges: []
    property bool todoHistoryOpen: false
    property bool todoCopied: false
    /** The items the list shows now: the filter (To do, Done, All) and the search. */
    function shownTodos() {
        if (board === null) return []
        const needle = todoSearch.trim().toLowerCase()
        return board.items.filter((item) => D.showsTodo(todoShow, item.state)
            && (needle === ""
                || item.title.toLowerCase().indexOf(needle) !== -1
                || item.notes.toLowerCase().indexOf(needle) !== -1
                || item.list.toLowerCase().indexOf(needle) !== -1))
    }
    function undoTodo(change) {
        calls.call("A0.todos", "undo", { change: change.id }, () => dashboard.read(), (words) => dashboard.problem = "Could not take it back: " + words)
    }
    function copyTodos() {
        todoClipboard.text = D.listMarkdown(shownTodos(), board === null ? ["To do"] : board.lists)
        todoClipboard.selectAll()
        todoClipboard.copy()
        todoClipboard.text = ""
        todoCopied = true
        todoCopiedTimer.restart()
    }
    TextEdit { id: todoClipboard; visible: false }
    Timer { id: todoCopiedTimer; interval: 2000; onTriggered: dashboard.todoCopied = false }
    /** The palette's Add a to-do (`typing`) and Open the to-do list: the dashboard at its to-do list. */
    function openTodos(typing) {
        todoShow = "open"
        showTab("todo")
        if (typing) Qt.callLater(() => newTodo.forceActiveFocus())
    }
    property string activeTab: "overview"
    property var workThreads: null
    readonly property string threadIds: workThreads === null ? "" : T.idList(workThreads.threads.map((thread) => thread.id))
    readonly property var knownIds: T.knownIds(threadIds)
    property string workThreadSearch: ""
    property string workThreadChat: ""
    property string workThreadFilter: "Open"
    property string selectedWorkThread: ""
    property var workThreadDetail: null
    property string workThreadReply: ""
    property double now: Date.now()
    property string workThreadProblem: ""
    property bool workThreadFilters: false
    property bool workThreadWaitingOnly: false
    property string workThreadKind: ""
    property string workThreadTagDraft: ""
    property bool addingWorkThreadTag: false
    function showTab(id) {
        activeTab = id
        const parts = {
            overview: overviewSection,
            workbench: workbenchPart,
            chats: chatsPart,
            tasks: tasksPart,
            usage: usagePart,
            statistics: statisticsPart,
            todo: todoPart
        }
        // A part's place in the page: the wide page holds some in a column of their own, whose `y` is the column's.
        const part = parts[id]
        scroll.contentY = Math.max(0, body.y + (part === undefined ? 0 : part.mapToItem(body, 0, 0).y) - 8)
    }
    /** Shows a thread, as it was read last at first; the one shown stays as it is until it is read again. */
    function readWorkThread(threadId) {
        const again = threadId === selectedWorkThread && workThreadDetail !== null
        const show = (answer) => {
            if (threadId !== dashboard.selectedWorkThread) return
            dashboard.workThreadDetail = answer
            dashboard.stamp++
        }
        const fail = (words) => dashboard.workThreadProblem = words
        selectedWorkThread = threadId
        workThreadProblem = ""
        if (again) {
            calls.call("A0.threads", "read", { id: threadId }, show, fail)
            return
        }
        workThreadDetail = null
        calls.open("A0.threads", "read", { id: threadId }, show, fail)
    }
    function openWorkThread(threadId) {
        showTab("workbench")
        readWorkThread(threadId)
    }
    function workThreadMatches(thread) {
        if (thread.state !== (workThreadFilter === "Open" ? "open" : "closed")) return false
        if (workThreadChat !== "" && thread.owner !== workThreadChat) return false
        if (workThreadWaitingOnly && thread.unanswered === 0) return false
        if (workThreadKind !== "" && thread.kind !== workThreadKind) return false
        const words = workThreadSearch.trim().toLowerCase()
        if (words === "") return true
        const terms = words.split(" ")
        for (const term of terms) {
            if (term === "") continue
            if (term.startsWith("kind:")) {
                if (thread.kind !== term.slice(5)) return false
            } else if (term.startsWith("tag:")) {
                if (thread.tags === undefined || thread.tags.indexOf(term.slice(4)) === -1) return false
            } else if (term === "is:waiting") {
                if (thread.unanswered === 0) return false
            } else if (thread.title.toLowerCase().indexOf(term) === -1
                       && (thread.last === null || thread.last.text.toLowerCase().indexOf(term) === -1)) return false
        }
        return true
    }
    function workThreadChatTitle(owner) {
        if (owner === null) return "No chat"
        const chats = workThreads === null || workThreads.chats === undefined ? [] : workThreads.chats
        const chat = chats.find((one) => one.threadId === owner)
        return chat === undefined || chat.title === null ? "A chat" : chat.title
    }
    function workThreadGroups() {
        if (workThreads === null) return []
        const groups = []
        const ordered = T.filtered(workThreads.threads.filter((thread) => dashboard.workThreadMatches(thread)), workThreadFilter)
        for (const thread of ordered) {
            let group = groups.find((one) => one.threadId === thread.owner)
            if (group === undefined) {
                group = { threadId: thread.owner, title: dashboard.workThreadChatTitle(thread.owner), threads: [] }
                groups.push(group)
            }
            group.threads.push(thread)
        }
        return groups
    }
    function kindIcon(kind) {
        return ({ "new": "circle-dashed", bug: "bug", feature: "sparkles", task: "list-checks",
                  question: "message-circle-question-mark", briefing: "newspaper" })[kind] ?? ""
    }
    function editThread(method, args) {
        calls.call("A0.threads", method, args, () => dashboard.read(), (words) => dashboard.problem = words)
    }
    function edit(method, args) {
        calls.call("A0.threads", method, args, () => {
            dashboard.read()
            if (args.id === dashboard.selectedWorkThread) dashboard.readWorkThread(args.id)
        }, (words) => dashboard.problem = words)
    }
    function saveWorkThreadTag() {
        const tag = workThreadTagDraft.trim().toLowerCase()
        if (tag === "" || tag.length > 32 || !/^[a-z0-9][a-z0-9._-]*$/.test(tag) || selectedWorkThread === "" || workThreadDetail === null) return
        const tags = workThreadDetail.summary.tags === undefined ? [] : workThreadDetail.summary.tags
        if (tags.indexOf(tag) !== -1) return
        workThreadTagDraft = ""
        addingWorkThreadTag = false
        edit("setTags", { id: selectedWorkThread, tags: tags.concat([tag]) })
    }
    function sendWorkThreadReply() {
        const id = selectedWorkThread
        const text = workThreadReply.trim()
        if (id === "" || text === "") return
        calls.call("A0.threads", "message", { id: id, text: text }, () => {
            workThreadReply = ""
            dashboard.read()
            dashboard.readWorkThread(id)
        }, (words) => dashboard.workThreadProblem = words)
    }
    onWorkThreadsChanged: {
        if (workThreads === null || selectedWorkThread !== "") return
        const groups = workThreadGroups()
        if (groups.length > 0 && groups[0].threads.length > 0) readWorkThread(groups[0].threads[0].id)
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
    property var statsShare: null
    property bool statsStarting: false
    property var usageScopes: null
    property bool activityAll: false
    property var ruleDraft: null
    // The rule editor's fields, as the web's (`RuleEditor`): each condition with its switch, how a provider's accounts
    // count, and who it pauses.
    property string ruleName: ""
    property string ruleFiveHour: "85"
    property bool ruleFiveHourOn: true
    property string ruleWeekly: "90"
    property bool ruleWeeklyOn: false
    property string rulePace: "95"
    property bool rulePaceOn: false
    property string ruleFrom: "08:00"
    property string ruleTo: "23:00"
    property bool ruleHoursOn: true
    property bool ruleTogether: false
    property bool ruleEveryChat: false
    property string ruleProvider: ""
    property var ruleChats: []
    property bool ruleForm: false
    property string todoEditNotes: ""
    property string todoEditList: ""
    property string todoEditDue: ""
    property string todoEditState: "open"
    readonly property PortCalls calls: PortCalls {}

    // Pauses or continues a chat through its own omp, as the web's Chats section: opened for the call (a view of this
    // connection's, counted by the server, so a tab of it stays open), the request, and let go after. The port has no
    // pause of its own: a call of `A0.chatSession.pause` was refused (live test, round 6).
    function hold(threadId, method) {
        const ask = method === "pause" ? "pause it" : "continue it"
        const failed = (words) => dashboard.problem = "Could not " + ask + ": " + words
        dashboard.problem = ""
        calls.call("A0.chatSession", "open", { threadId: threadId }, () => {
            const release = (then) => calls.call("A0.chatSession", "close", { threadId: threadId }, then, then)
            calls.call("A0.chatSession", "request", { threadId: threadId, method: method, params: {} },
                () => release(() => dashboard.read()),
                (words) => release(() => failed(words)))
        }, failed)
    }

    function read() {
        dashboard.now = Date.now()
        calls.call("A0.runningChats", "list", {}, (answer) => { dashboard.running = answer.chats; dashboard.runningReady = true; dashboard.stamp++ }, (words) => { dashboard.runningReady = true; dashboard.problem = words })
        calls.call("A0.stats", "summary", { range: "24h" }, (answer) => { dashboard.stats = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.questions", "list", {}, (answer) => { dashboard.questions = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.tasks", "list", {}, (answer) => { dashboard.tasks = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.todos", "list", {}, (answer) => { dashboard.board = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        calls.call("A0.todos", "history", {}, (answer) => dashboard.todoChanges = answer.changes, (words) => dashboard.problem = words)
        calls.call("A0.todos", "mirror", {}, (answer) => {
            dashboard.todoMirror = answer
            if (answer.address !== null) dashboard.mirrorAddress = answer.address
            if (answer.target !== null) dashboard.mirrorTarget = answer.target
        }, (words) => dashboard.problem = words)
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
        calls.call("A0.threads", "list", {}, (answer) => { dashboard.workThreads = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
    }
    function readStatsDetail() {
        const range = statsRange
        calls.open("A0.stats", "summary", { range: range }, (answer) => {
            if (range !== dashboard.statsRange) return
            dashboard.statsDetail = answer
            dashboard.stamp++
        }, (words) => dashboard.problem = words)
    }
    function todoMirrorWords() {
        if (todoMirror === null || todoMirror.target === null) return "Off."
        if (todoMirror.lastWrite === null) return "Set; it is written after the next change."
        return todoMirror.lastWrite.ok
            ? "Written at " + Qt.formatTime(new Date(todoMirror.lastWrite.at), "hh:mm AP") + "."
            : "The last write failed at " + Qt.formatTime(new Date(todoMirror.lastWrite.at), "hh:mm AP") + ": " + (todoMirror.lastWrite.problem || "no reason given") + "."
    }
    function saveTodoMirror() {
        const args = { address: mirrorAddress.trim(), target: mirrorTarget.trim() }
        if (mirrorToken.trim() !== "") args.token = mirrorToken.trim()
        mirrorSaving = true
        calls.call("A0.todos", "setMirror", args, (answer) => {
            todoMirror = answer
            mirrorToken = ""
            mirrorSaving = false
            if (answer.lastWrite !== null && answer.lastWrite.ok) mirrorOpen = false
        }, (words) => { mirrorSaving = false; problem = words })
    }
    function turnOffTodoMirror() {
        calls.call("A0.todos", "setMirror", { off: true }, (answer) => { todoMirror = answer; mirrorOpen = false }, (words) => problem = words)
    }
    function openStats() {
        statsStarting = true
        problem = ""
        const openShare = (share) => {
            statsShare = share
            calls.call("A0.shares", "open", { id: share.id }, (answer) => {
                statsStarting = false
                Qt.openUrlExternally(answer.url)
            }, (words) => { statsStarting = false; problem = words })
        }
        if (statsShare === null) calls.call("A0.shares", "shareStats", {}, (share) => openShare(share), (words) => { statsStarting = false; problem = words })
        else openShare(statsShare)
    }
    function ruleScopeWords(rule) {
        const scope = usageScopes === null ? null : usageScopes.scopes.find((each) => each.id === rule.id)
        return D.usageScopeWords(rule, scope || { everyChat: false, provider: null })
    }
    function editRule(rule) {
        // A new rule starts as the web's (`NEW_RULE`): the 5-hour window at 85 % and 8:00 to 23:00, for the chats picked.
        ruleDraft = rule === null ? null : JSON.parse(JSON.stringify(rule))
        const scope = rule === null || usageScopes === null ? null : usageScopes.scopes.find((each) => each.id === rule.id)
        ruleName = rule === null ? "Day hours" : rule.name
        ruleFiveHourOn = rule === null || rule.fiveHourAt !== null
        ruleFiveHour = rule === null || rule.fiveHourAt === null ? "85" : String(rule.fiveHourAt)
        ruleWeeklyOn = rule !== null && rule.weeklyAt !== null
        ruleWeekly = rule === null || rule.weeklyAt === null ? "90" : String(rule.weeklyAt)
        rulePaceOn = rule !== null && rule.paceAt !== null
        rulePace = rule === null || rule.paceAt === null ? "95" : String(rule.paceAt)
        ruleHoursOn = rule === null || rule.hours !== null
        ruleFrom = rule === null || rule.hours === null ? "08:00" : rule.hours.from
        ruleTo = rule === null || rule.hours === null ? "23:00" : rule.hours.to
        ruleTogether = rule !== null && rule.accounts === "together"
        ruleEveryChat = scope !== null && scope !== undefined && scope.everyChat
        ruleProvider = scope === null || scope === undefined || scope.provider === null ? "" : scope.provider
        ruleChats = rule === null ? [] : rule.chats.slice()
        ruleForm = true
    }
    /** The chats the editor lists: those running, then those the rule names that are not. */
    function ruleListed() {
        const ids = (running || []).map((chat) => chat.threadId)
        for (const id of ruleChats) if (ids.indexOf(id) === -1) ids.push(id)
        return ids
    }
    function saveTask() {
        if (taskSaving) return
        const text = taskDraft.trim()
        if (text === "") {
            taskProblem = "Write the message first."
            return
        }
        const choice = D.taskChoices(running).find((each) => each.value === taskTarget)
        if (editingTask === "" && choice === undefined) {
            taskProblem = "Open a chat first: a task goes to a running chat, or a new chat in its folder."
            return
        }
        let when
        if (taskWhen === "at") {
            const at = D.fromLocalInput(taskAt)
            if (at === null) {
                taskProblem = "Pick the time it goes."
                return
            }
            when = { kind: "at", at: at }
        } else {
            when = { kind: taskWhen === "reset" && taskTarget.startsWith("new:") ? "free" : taskWhen }
        }
        taskSaving = true
        taskProblem = ""
        const done = () => {
            taskDraft = ""
            editingTask = ""
            taskForm = false
            taskSaving = false
            read()
        }
        const failed = (words) => {
            taskSaving = false
            taskProblem = words
        }
        if (editingTask !== "") {
            calls.call("A0.tasks", "update", { id: editingTask, text: text, when: when }, done, failed)
        } else {
            const target = taskTarget.startsWith("new:")
                ? { kind: "new", folder: taskTarget.slice(4) }
                : { kind: "chat", threadId: taskTarget.slice(5) }
            calls.call("A0.tasks", "add", { text: text, target: target, label: choice.name, when: when }, done, failed)
        }
    }
    function saveRule() {
        const fiveHourAt = ruleFiveHourOn ? D.percentOf(ruleFiveHour) : null
        const weeklyAt = ruleWeeklyOn ? D.percentOf(ruleWeekly) : null
        const paceAt = rulePaceOn ? D.percentOf(rulePace) : null
        if ((ruleFiveHourOn && fiveHourAt === null) || (ruleWeeklyOn && weeklyAt === null) || (rulePaceOn && paceAt === null)) {
            problem = "A percent is a whole number from 1 to 100."
            return
        }
        if (ruleHoursOn && (!D.isClock(ruleFrom.trim()) || !D.isClock(ruleTo.trim()))) {
            problem = "Write the hours as HH:MM, from 00:00 to 23:59."
            return
        }
        if (ruleHoursOn && ruleFrom.trim() === ruleTo.trim()) {
            problem = "The hours start and end at the same time."
            return
        }
        if (!ruleFiveHourOn && !ruleWeeklyOn && !rulePaceOn && !ruleHoursOn) {
            problem = "Turn on at least one condition."
            return
        }
        if (ruleName.trim() === "") {
            problem = "Give the rule a name."
            return
        }
        const rule = ruleDraft === null
            ? { id: Date.now().toString(36) + Math.random().toString(36).slice(2), enabled: true }
            : JSON.parse(JSON.stringify(ruleDraft))
        rule.name = ruleName.trim()
        rule.chats = ruleChats.slice()
        rule.fiveHourAt = fiveHourAt
        rule.weeklyAt = weeklyAt
        rule.paceAt = paceAt
        rule.hours = ruleHoursOn ? { from: ruleFrom.trim(), to: ruleTo.trim() } : null
        rule.accounts = ruleTogether ? "together" : "fullest"
        const scope = { id: rule.id, everyChat: ruleEveryChat, provider: ruleProvider === "" ? null : ruleProvider }
        problem = ""
        calls.call("A0.chatSession", "setUsageRule", rule, () => {
            calls.call("A0.chatSession", "setUsageRuleScope", scope, () => { ruleDraft = null; ruleForm = false; read() }, (words) => problem = words)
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
    onVisibleChanged: if (visible) read()
    // Read again every 30 seconds, as the web's dashboard (`READ_EVERY_MS`), and at once when omp's questions or the
    // to-do list change. It read its 22 calls every 3 seconds, each answer drawing the page again: the owner's laptop
    // lagged everywhere while the dashboard showed (round 28).
    Timer {
        interval: 30000
        repeat: true
        running: dashboard.visible
        onTriggered: dashboard.read()
    }
    Connections {
        target: dashboard.appSession
        function onWaitingChanged() {
            if (!dashboard.visible) return
            dashboard.calls.call("A0.questions", "list", {}, (answer) => { dashboard.questions = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
            dashboard.calls.call("A0.todos", "list", {}, (answer) => { dashboard.board = answer; dashboard.stamp++ }, (words) => dashboard.problem = words)
        }
    }
    Timer {
        interval: 60000
        repeat: true
        running: dashboard.visible
        onTriggered: dashboard.now = Date.now()
    }
    anchors.fill: parent
    Rectangle { anchors.fill: parent; color: Theme.panel }
    ColumnLayout {
        anchors.fill: parent
        spacing: 0
        // The title and the tabs, wrapping onto a second line in a narrow window as the web's header does: a strip that
        // scrolled sideways hid To do past the right edge at 800 px, with no way to reach it by pointer (round 12).
        Flow {
            Layout.fillWidth: true
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            Layout.rightMargin: 8
            spacing: 4
            Label {
                height: 28
                verticalAlignment: Text.AlignVCenter
                text: "Dashboard"
                color: Theme.t1
                font.pixelSize: Theme.px(16)
                font.weight: Font.Medium
                leftPadding: 16
                rightPadding: 12
            }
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
                delegate: Item {
                    required property var modelData
                    width: tabText.implicitWidth + 20
                    height: 28
                    Label {
                        id: tabText
                        anchors.centerIn: parent
                        text: modelData.label
                        color: dashboard.activeTab === modelData.id || tabMouse.containsMouse ? Theme.t1 : Theme.t2
                        font.pixelSize: Theme.body
                    }
                    MouseArea {
                        id: tabMouse
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onClicked: dashboard.showTab(modelData.id)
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
            contentHeight: body.height + 32
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            ColumnLayout {
                id: body
                x: Math.max(0, (scroll.width - 1400) / 2) + 16
                y: 16
                width: Math.min(scroll.width, 1400) - 32
                height: implicitHeight
                spacing: 16
                GridLayout {
                    id: overviewSection
                    Layout.fillWidth: true
                    // Its tiles show "…" until omp's statistics are read.
                    WaitProbe { name: "dashboard: statistics"; screen: "dashboard"; waiting: dashboard.stats === null }
                    rowSpacing: 12
                    columnSpacing: 12
                    columns: width >= 1400 ? 5 : width >= 672 ? 3 : 2
                    DashboardTile { title: "Spent in 24 hours"; value: dashboard.stats === null ? "…" : D.dollars(dashboard.stats.totals.cost); note: dashboard.stats === null ? "Reading omp's statistics" : D.requestWords(dashboard.stats.totals.requests); valueInk: Theme.accentInk }
                    DashboardTile { title: "Spent in 7 days"; value: dashboard.weekStats === null ? "…" : D.dollars(dashboard.weekStats.totals.cost); note: dashboard.weekStats === null ? "" : D.requestWords(dashboard.weekStats.totals.requests) }
                    DashboardTile { title: "Tokens in 24 hours"; value: dashboard.stats === null ? "…" : D.compact(dashboard.stats.totals.inputTokens + dashboard.stats.totals.cacheReadTokens + dashboard.stats.totals.outputTokens); note: dashboard.stats === null ? "" : D.percent(dashboard.stats.totals.cacheRate) + " from the cache" }
                    DashboardTile { title: "Failed in 24 hours"; value: dashboard.stats === null ? "…" : D.percent(dashboard.stats.totals.errorRate); note: dashboard.stats === null ? "" : dashboard.stats.totals.failed + " of " + D.requestWords(dashboard.stats.totals.requests) }
                    Rectangle {
                        Layout.fillWidth: true
                        radius: Theme.radius(8)
                        color: Theme.panel
                        border.color: Theme.l2
                        implicitHeight: runningCard.implicitHeight + 20
                        ColumnLayout {
                            id: runningCard
                            anchors.fill: parent
                            anchors.leftMargin: 12
                            anchors.rightMargin: 12
                            anchors.topMargin: 10
                            anchors.bottomMargin: 10
                            spacing: 2
                            Label { text: "Chats running"; color: Theme.t3; font.pixelSize: Theme.small }
                            Label { text: String(dashboard.running.length); color: Theme.t1; font.pixelSize: Math.round(20 * Theme.rem); font.weight: Font.Medium }
                            Flow {
                                Layout.fillWidth: true
                                spacing: 12
                                Repeater {
                                    model: [
                                        { state: "working", label: "working", color: Theme.live },
                                        { state: "waiting", label: "wait for you", color: Theme.warn },
                                        { state: "paused", label: "paused", color: Theme.warn },
                                        { state: "idle", label: "idle", color: Theme.t4 }
                                    ]
                                    delegate: RowLayout {
                                        required property var modelData
                                        spacing: 6
                                        Rectangle { Layout.preferredWidth: 6; Layout.preferredHeight: 6; radius: 3; color: modelData.color }
                                        Label { text: dashboard.running.filter((chat) => chat.state === modelData.state).length + " " + modelData.label; color: Theme.t2; font.pixelSize: Theme.small }
                                    }
                                }
                            }
                        }
                    }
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
                Rectangle {
                    id: workbenchPart
                    Layout.fillWidth: true
                    radius: Theme.radius(8)
                    color: Theme.panel
                    border.color: Theme.l2
                    implicitHeight: workbenchContent.implicitHeight + 2
                    ColumnLayout {
                        id: workbenchContent
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.leftMargin: 1
                        anchors.rightMargin: 1
                        anchors.topMargin: 1
                        height: implicitHeight
                        spacing: 0
                        SectionTitle { id: briefingSection; title: "Briefing"; hint: "Each morning at 9:00: what needs you, what is in progress, what was done and what went quiet, in every chat; each title opens its thread." }
                        Label {
                            visible: dashboard.workThreads === null || dashboard.workThreads.briefing === null
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.bottomMargin: 16
                            text: dashboard.workThreads === null ? "Reading the briefing…" : "No briefing yet: the first is written at 9:00 in the morning, server time."
                            WaitProbe { name: "dashboard: briefing"; screen: "dashboard"; waiting: dashboard.workThreads === null }
                            color: Theme.t3
                            font.pixelSize: Theme.body
                            wrapMode: Text.Wrap
                        }
                        Label {
                            visible: dashboard.workThreads !== null && dashboard.workThreads.briefing !== null
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            text: dashboard.workThreads === null || dashboard.workThreads.briefing === null ? "" : "Written " + Qt.formatDateTime(new Date(dashboard.workThreads.briefing.at), "ddd, MMM d, h:mm AP")
                            color: Theme.t3
                            font.pixelSize: Theme.small
                        }
                        MarkdownText {
                            visible: dashboard.workThreads !== null && dashboard.workThreads.briefing !== null
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.bottomMargin: 16
                            markdown: dashboard.workThreads === null || dashboard.workThreads.briefing === null ? "" : dashboard.workThreads.briefing.text
                            knownIds: dashboard.knownIds
                            fontSize: Theme.body
                            onOpenThread: (threadId) => dashboard.openWorkThread(threadId)
                        }
                        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                        SectionTitle { title: "Workbench"; hint: "Every chat's threads, one per plan, feature, bug or question: pick one to read it, answer its questions and write in it." }
                        GridLayout {
                            id: workbenchGrid
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.bottomMargin: 16
                            Layout.preferredHeight: 704
                            // From the box's width, which the window sets: from the grid's own, two columns kept it at
                            // their least width (over 700), so a narrower window never went to one and the section ran
                            // past its box (live test, round 9).
                            columns: workbenchPart.width - 34 >= 700 ? 2 : 1
                            columnSpacing: 12
                            ColumnLayout {
                                Layout.fillWidth: true
                                Layout.alignment: Qt.AlignTop
                                Layout.preferredWidth: (workbenchPart.width - 44) / 3
                                spacing: 8
                                RowLayout {
                                    Layout.fillWidth: true
                                    spacing: 2
                                    AppButton {
                                        size: "sm"
                                        Layout.preferredHeight: 26
                                        variant: dashboard.workThreadFilter === "Open" ? "secondary" : "ghost"
                                        text: "Open " + (dashboard.workThreads === null ? 0 : dashboard.workThreads.threads.filter((thread) => thread.state === "open").length)
                                        onClicked: dashboard.workThreadFilter = "Open"
                                    }
                                    AppButton {
                                        size: "sm"
                                        Layout.preferredHeight: 26
                                        variant: dashboard.workThreadFilter === "Closed" ? "secondary" : "ghost"
                                        text: "Closed " + (dashboard.workThreads === null ? 0 : dashboard.workThreads.threads.filter((thread) => thread.state === "closed").length)
                                        onClicked: dashboard.workThreadFilter = "Closed"
                                    }
                                }
                                AppSelect {
                                    Layout.preferredWidth: 192
                                    Layout.alignment: Qt.AlignLeft
                                    model: ["Every chat"].concat(dashboard.workThreads === null || dashboard.workThreads.chats === undefined ? [] : dashboard.workThreads.chats.map((chat) => chat.title || "A chat"))
                                    currentIndex: dashboard.workThreadChat === "" ? 0 : Math.max(0, (dashboard.workThreads === null || dashboard.workThreads.chats === undefined ? [] : dashboard.workThreads.chats).findIndex((chat) => chat.threadId === dashboard.workThreadChat) + 1)
                                    Accessible.name: "Chat"
                                    onActivated: dashboard.workThreadChat = index === 0 || dashboard.workThreads === null || dashboard.workThreads.chats === undefined ? "" : dashboard.workThreads.chats[index - 1].threadId
                                }
                                RowLayout {
                                    Layout.fillWidth: true
                                    spacing: 4
                                    AppField {
                                        Layout.fillWidth: true
                                        Layout.maximumWidth: 228
                                        Layout.preferredHeight: 28
                                        placeholderText: "Search, or kind:bug tag:ios"
                                        Accessible.name: "Search threads"
                                        text: dashboard.workThreadSearch
                                        onTextChanged: dashboard.workThreadSearch = text
                                    }
                                    AppButton {
                                        id: threadFilterButton
                                        size: "sm"
                                        variant: "outline"
                                        shape: "list-filter"
                                        Accessible.name: "Filter"
                                        onClicked: threadFilterMenu.open()
                                        AppMenu {
                                            id: threadFilterMenu
                                            AppMenuItem {
                                                text: "Waiting on me"
                                                checkable: true
                                                checked: dashboard.workThreadWaitingOnly
                                                onTriggered: dashboard.workThreadWaitingOnly = checked
                                            }
                                            AppMenuLine {}
                                            AppMenuItem {
                                                text: "Bug"
                                                checkable: true
                                                checked: dashboard.workThreadKind === "bug"
                                                onTriggered: dashboard.workThreadKind = checked ? "bug" : ""
                                            }
                                            AppMenuItem {
                                                text: "Feature"
                                                checkable: true
                                                checked: dashboard.workThreadKind === "feature"
                                                onTriggered: dashboard.workThreadKind = checked ? "feature" : ""
                                            }
                                            AppMenuItem {
                                                text: "Task"
                                                checkable: true
                                                checked: dashboard.workThreadKind === "task"
                                                onTriggered: dashboard.workThreadKind = checked ? "task" : ""
                                            }
                                            AppMenuItem {
                                                text: "Question"
                                                checkable: true
                                                checked: dashboard.workThreadKind === "question"
                                                onTriggered: dashboard.workThreadKind = checked ? "question" : ""
                                            }
                                            AppMenuItem {
                                                text: "New (not sorted)"
                                                checkable: true
                                                checked: dashboard.workThreadKind === "new"
                                                onTriggered: dashboard.workThreadKind = checked ? "new" : ""
                                            }
                                        }
                                    }
                                }
                                Label {
                                    visible: dashboard.workThreads === null || dashboard.workThreadGroups().length === 0
                                    Layout.fillWidth: true
                                    Layout.topMargin: 8
                                    text: dashboard.workThreads === null ? "Reading the threads…" : dashboard.workThreadSearch.trim() !== "" || dashboard.workThreadWaitingOnly || dashboard.workThreadKind !== "" ? "No " + dashboard.workThreadFilter.toLowerCase() + " thread matches." : dashboard.workThreadFilter === "Open" ? "No open threads." : "No closed threads."
                                    WaitProbe { name: "dashboard: threads"; screen: "dashboard"; waiting: dashboard.workThreads === null }
                                    color: Theme.t3
                                    font.pixelSize: Theme.body
                                }
                                Repeater {
                                    model: dashboard.workThreadGroups()
                                    delegate: ColumnLayout {
                                        required property var modelData
                                        Layout.fillWidth: true
                                        spacing: 4
                                        RowLayout {
                                            Layout.fillWidth: true
                                            Layout.leftMargin: 4
                                            Layout.rightMargin: 4
                                            Label { Layout.fillWidth: true; text: modelData.title; color: Theme.t2; font.pixelSize: Theme.small; font.weight: Font.Medium; elide: Text.ElideRight }
                                            AppButton {
                                                visible: modelData.threadId !== null
                                                size: "xs"
                                                variant: "ghost"
                                                text: "Open chat"
                                                onClicked: dashboard.appSession.openChat(modelData.threadId, "")
                                            }
                                        }
                                        Repeater {
                                            model: modelData.threads
                                            delegate: ThreadRow {
                                                required property var modelData
                                                Layout.fillWidth: true
                                                bench: dashboard
                                                thread: modelData
                                                reading: dashboard.selectedWorkThread === modelData.id
                                                subs: T.subsOf(dashboard.workThreads.threads, modelData.id)
                                                partOf: T.titleOf(dashboard.workThreads.threads, modelData.parent) ?? ""
                                                onOpened: dashboard.openWorkThread(modelData.id)
                                            }
                                        }
                                    }
                                }
                            }
                            Rectangle {
                                id: workThreadPanel
                                property var summary: dashboard.workThreadDetail === null ? null : dashboard.workThreadDetail.summary
                                Layout.fillWidth: true
                                Layout.fillHeight: true
                                Layout.preferredWidth: (workbenchPart.width - 44) * 2 / 3
                                radius: Theme.radius(8)
                                color: Theme.panel
                                border.color: Theme.l2
                                ColumnLayout {
                                    id: threadPanelColumn
                                    anchors.fill: parent
                                    spacing: 0
                                    visible: workThreadPanel.summary !== null
                                    ColumnLayout {
                                        Layout.fillWidth: true
                                        Layout.leftMargin: 12
                                        Layout.rightMargin: 12
                                        Layout.topMargin: 8
                                        Layout.bottomMargin: 8
                                        spacing: 8
                                        RowLayout {
                                            Layout.fillWidth: true
                                            spacing: 4
                                            Item { Layout.fillWidth: true }
                                            AppButton {
                                                visible: workThreadPanel.summary !== null && workThreadPanel.summary.owner !== null
                                                size: "sm"
                                                variant: "ghost"
                                                text: "Open its chat"
                                                onClicked: dashboard.appSession.openChat(workThreadPanel.summary.owner, "")
                                            }
                                            AppButton {
                                                visible: workThreadPanel.summary !== null
                                                size: "sm"
                                                variant: "outline"
                                                shape: workThreadPanel.summary !== null && workThreadPanel.summary.state === "open" ? "check" : "circle-dot"
                                                text: workThreadPanel.summary !== null && workThreadPanel.summary.state === "open" ? "Close thread" : "Reopen"
                                                onClicked: if (workThreadPanel.summary !== null) dashboard.edit("setState", { id: workThreadPanel.summary.id, state: workThreadPanel.summary.state === "open" ? "closed" : "open" })
                                            }
                                        }
                                        Label {
                                            Layout.fillWidth: true
                                            text: workThreadPanel.summary === null ? "" : workThreadPanel.summary.title
                                            color: Theme.t1
                                            font.pixelSize: Theme.px(15)
                                            font.weight: Font.DemiBold
                                            wrapMode: Text.Wrap
                                        }
                                        Flow {
                                            Layout.fillWidth: true
                                            spacing: 8
                                            Rectangle {
                                                visible: workThreadPanel.summary !== null
                                                implicitWidth: stateLabel.implicitWidth + 16
                                                implicitHeight: stateLabel.implicitHeight + 6
                                                radius: height / 2
                                                color: workThreadPanel.summary !== null && workThreadPanel.summary.state === "open" ? Theme.faded(Theme.ok, 0.15) : Theme.l2
                                                RowLayout {
                                                    id: stateLabel
                                                    anchors.centerIn: parent
                                                    spacing: 4
                                                    Icon { shape: workThreadPanel.summary !== null && workThreadPanel.summary.state === "open" ? "circle-dot" : "circle-check"; size: 12; color: workThreadPanel.summary !== null && workThreadPanel.summary.state === "open" ? Theme.ok : Theme.t2 }
                                                    Label { text: workThreadPanel.summary === null ? "" : T.STATE_LABELS[workThreadPanel.summary.state]; color: workThreadPanel.summary !== null && workThreadPanel.summary.state === "open" ? Theme.ok : Theme.t2; font.pixelSize: Theme.small; font.weight: Font.Medium }
                                                }
                                            }
                                            Label {
                                                visible: workThreadPanel.summary !== null && T.waitsOnYou(workThreadPanel.summary)
                                                text: "Waiting on you"
                                                color: Theme.warn
                                                font.pixelSize: Theme.small
                                            }
                                            AppButton {
                                                visible: workThreadPanel.summary !== null
                                                size: "xs"
                                                variant: "ghost"
                                                shape: dashboard.kindIcon(workThreadPanel.summary === null ? "" : workThreadPanel.summary.kind)
                                                text: workThreadPanel.summary === null ? "" : T.kindLabel(workThreadPanel.summary.kind)
                                                onClicked: threadKindMenu.open()
                                                AppMenu {
                                                    id: threadKindMenu
                                                    Repeater {
                                                        model: T.SORTED_KINDS
                                                        delegate: AppMenuItem {
                                                            required property var modelData
                                                            text: T.kindLabel(modelData)
                                                            shape: dashboard.kindIcon(modelData)
                                                            checkable: true
                                                            checked: workThreadPanel.summary !== null && workThreadPanel.summary.kind === modelData
                                                            onTriggered: if (workThreadPanel.summary !== null) dashboard.edit("setKind", { id: workThreadPanel.summary.id, kind: modelData })
                                                        }
                                                    }
                                                }
                                            }
                                            Label {
                                                visible: workThreadPanel.summary !== null
                                                text: workThreadPanel.summary === null ? "" : "opened " + T.whenText(workThreadPanel.summary.createdAt) + " by " + T.authorName(workThreadPanel.summary.createdBy, workThreadPanel.summary.owner)
                                                color: Theme.t3
                                                font.pixelSize: Theme.small
                                            }
                                            Repeater {
                                                model: workThreadPanel.summary === null || workThreadPanel.summary.tags === undefined ? [] : workThreadPanel.summary.tags
                                                delegate: Label {
                                                    required property var modelData
                                                    text: modelData
                                                    color: Theme.t2
                                                    font.pixelSize: Theme.small
                                                    leftPadding: 8
                                                    rightPadding: 8
                                                    background: Rectangle { radius: Theme.radius(6); color: Theme.l1 }
                                                }
                                            }
                                            AppButton {
                                                visible: workThreadPanel.summary !== null && workThreadPanel.summary.kind !== "briefing"
                                                size: "xs"
                                                variant: "ghost"
                                                text: dashboard.addingWorkThreadTag ? "Cancel tag" : "+ Tag"
                                                onClicked: { dashboard.addingWorkThreadTag = !dashboard.addingWorkThreadTag; dashboard.workThreadTagDraft = "" }
                                            }
                                        }
                                        RowLayout {
                                            visible: dashboard.addingWorkThreadTag && workThreadPanel.summary !== null
                                            Layout.fillWidth: true
                                            AppField {
                                                Layout.fillWidth: true
                                                Layout.preferredHeight: 28
                                                placeholderText: "Find or make a tag"
                                                Accessible.name: "Tag"
                                                text: dashboard.workThreadTagDraft
                                                onTextChanged: dashboard.workThreadTagDraft = text
                                            }
                                            AppButton { size: "xs"; text: "Add tag"; onClicked: dashboard.saveWorkThreadTag() }
                                        }
                                    }
                                    Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                                    Flickable {
                                        id: threadTimeline
                                        Layout.fillWidth: true
                                        Layout.fillHeight: true
                                        contentWidth: width
                                        contentHeight: threadEntries.implicitHeight + 24
                                        clip: true
                                        boundsBehavior: Flickable.StopAtBounds
                                        ScrollBar.vertical: AppScrollBar {}
                                        ColumnLayout {
                                            id: threadEntries
                                            x: 12
                                            y: 12
                                            width: Math.max(0, threadTimeline.width - 24)
                                            height: implicitHeight
                                            spacing: 12
                                            Repeater {
                                                model: dashboard.workThreadDetail === null ? [] : dashboard.workThreadDetail.entries.filter((entry) => entry.type !== "answer" && entry.type !== "sent")
                                                delegate: ColumnLayout {
                                                    required property var modelData
                                                    readonly property var eventWords: T.eventText(modelData)
                                                    Layout.fillWidth: true
                                                    spacing: 4
                                                    Label {
                                                        visible: eventWords !== null
                                                        Layout.fillWidth: true
                                                        text: eventWords === null ? "" : T.authorName(modelData.by, workThreadPanel.summary === null ? null : workThreadPanel.summary.owner) + " " + eventWords.text + " · " + T.sinceText(modelData.at, dashboard.now)
                                                        color: Theme.t3
                                                        font.pixelSize: Theme.small
                                                        wrapMode: Text.Wrap
                                                    }
                                                    RowLayout {
                                                        visible: (modelData.text !== undefined && modelData.text !== "") || modelData.type === "question"
                                                        Layout.fillWidth: true
                                                        spacing: 8
                                                        Label { Layout.fillWidth: true; text: T.authorName(modelData.by, workThreadPanel.summary === null ? null : workThreadPanel.summary.owner); color: Theme.t1; font.pixelSize: Theme.small; font.weight: Font.Medium }
                                                        Label { text: T.sinceText(modelData.at, dashboard.now); color: Theme.t3; font.pixelSize: Theme.small }
                                                    }
                                                    Rectangle {
                                                        visible: (modelData.text !== undefined && modelData.text !== "") || modelData.type === "question"
                                                        Layout.fillWidth: true
                                                        radius: Theme.radius(8)
                                                        color: Theme.raise
                                                        border.color: Theme.l2
                                                        implicitHeight: entryContent.implicitHeight + 16
                                                        ColumnLayout {
                                                            id: entryContent
                                                            anchors.fill: parent
                                                            anchors.margins: 8
                                                            Label {
                                                                visible: modelData.type === "question"
                                                                Layout.fillWidth: true
                                                                text: modelData.questions === undefined ? "" : modelData.questions.map((question) => question.question).join("\n")
                                                                color: Theme.t1
                                                                font.pixelSize: Theme.body
                                                                wrapMode: Text.Wrap
                                                            }
                                                            MarkdownText {
                                                                visible: modelData.text !== undefined && modelData.text !== ""
                                                                Layout.fillWidth: true
                                                                markdown: modelData.text || ""
                                                                knownIds: dashboard.knownIds
                                                                fontSize: Theme.body
                                                                onOpenThread: (threadId) => dashboard.openWorkThread(threadId)
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    ColumnLayout {
                                        Layout.fillWidth: true
                                        Layout.leftMargin: 12
                                        Layout.rightMargin: 12
                                        Layout.bottomMargin: 12
                                        spacing: 4
                                        RowLayout {
                                            Layout.fillWidth: true
                                            AppArea {
                                                Layout.fillWidth: true
                                                Layout.preferredHeight: 56
                                                placeholderText: "Reply in the thread…"
                                                Accessible.name: "Write in the thread"
                                                text: dashboard.workThreadReply
                                                wrapMode: TextEdit.Wrap
                                                onTextChanged: dashboard.workThreadReply = text
                                            }
                                            AppButton {
                                                variant: "default"
                                                text: "Send"
                                                enabled: dashboard.workThreadReply.trim() !== ""
                                                onClicked: dashboard.sendWorkThreadReply()
                                            }
                                        }
                                        Label { visible: dashboard.workThreadProblem !== ""; Layout.fillWidth: true; text: dashboard.workThreadProblem; color: Theme.bad; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                                    }
                                }
                                Label {
                                    anchors.centerIn: parent
                                    visible: dashboard.workThreadDetail === null && dashboard.selectedWorkThread === ""
                                    text: "Pick a thread to read it here."
                                    color: Theme.t3
                                    font.pixelSize: Theme.body
                                }
                                Label {
                                    anchors.centerIn: parent
                                    visible: dashboard.workThreadDetail === null && dashboard.selectedWorkThread !== "" && dashboard.workThreadProblem === ""
                                    text: "Reading the thread…"
                                    WaitProbe { name: "dashboard: a thread"; screen: "dashboard"; waiting: dashboard.workThreadDetail === null && dashboard.selectedWorkThread !== "" && dashboard.workThreadProblem === "" }
                                    color: Theme.t3
                                    font.pixelSize: Theme.body
                                }
                                Label {
                                    anchors.centerIn: parent
                                    visible: dashboard.workThreadDetail === null && dashboard.workThreadProblem !== ""
                                    text: dashboard.workThreadProblem
                                    color: Theme.bad
                                    font.pixelSize: Theme.body
                                    wrapMode: Text.Wrap
                                }
                                }
                        }
                        Rectangle { Layout.fillWidth: true; Layout.preferredHeight: 1; color: Theme.l2 }
                        SectionTitle { title: "Questions"; hint: "Chats omp stopped to ask you something. Answered here, the chat goes on." }
                        Label { visible: dashboard.questions === null; Layout.leftMargin: 16; text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; WaitProbe { name: "dashboard: questions"; screen: "dashboard"; waiting: dashboard.questions === null } }
                        ColumnLayout {
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.bottomMargin: 14
                            spacing: 5
                            Label {
                                // Filled, so it wraps: a layout holds an unfilled item at its unwrapped width, and this
                                // one set the whole column's least width (the Briefing and Workbench ran past their box).
                                Layout.fillWidth: true
                                visible: dashboard.questions !== null && D.openQuestionsIn(dashboard.questions) === 0
                                text: "No chat is stopped waiting for you. When omp stops a chat to ask you, the question shows here and above the chat's message box."
                                color: Theme.t3
                                font.pixelSize: Theme.body
                                wrapMode: Text.Wrap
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
                    }
                }
                // From 1024 px the parts go side by side as the web's page: chats, tasks and the to-do list on the left,
                // usage and statistics on the right (its `@5xl` grid, 1.15fr and 1fr); narrower, one under the other.
                GridLayout {
                    Layout.fillWidth: true
                    columns: width >= 1024 ? 2 : 1
                    columnSpacing: 16
                    rowSpacing: 16
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.preferredWidth: 0
                    Layout.horizontalStretchFactor: 115
                    Layout.alignment: Qt.AlignTop
                    spacing: 16
                Rectangle {
                    id: chatsPart
                    Layout.fillWidth: true
                    radius: Theme.radius(8)
                    color: Theme.panel
                    border.color: Theme.l2
                    implicitHeight: chatsContent.implicitHeight + 2
                    ColumnLayout {
                        id: chatsContent
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.leftMargin: 1
                        anchors.rightMargin: 1
                        anchors.topMargin: 1
                        height: implicitHeight
                        spacing: 0
                SectionTitle { id: chatsSection; title: "Chats"; hint: "Every chat running now: what it does, the model it answers with, and its part of its window." }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.bottomMargin: 14
                    spacing: 4
                    Label { visible: !dashboard.runningReady; text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; WaitProbe { name: "dashboard: running chats"; screen: "dashboard"; waiting: !dashboard.runningReady } }
                    Label { visible: dashboard.runningReady && dashboard.running.length === 0; text: "No chat is running now."; color: Theme.t3; font.pixelSize: Theme.body }
                    Repeater {
                        model: dashboard.running
                        delegate: ColumnLayout {
                            required property var modelData
                            required property int index
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            RowLayout {
                                Layout.fillWidth: true
                                spacing: 12
                                Accessible.role: Accessible.ListItem
                                Accessible.name: (modelData.title || "New chat") + ", " + (D.STATE_WORDS[modelData.state] || modelData.state)
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 2
                                    RowLayout {
                                        Layout.fillWidth: true
                                        spacing: 8
                                        Rectangle {
                                            Layout.preferredWidth: 8
                                            Layout.preferredHeight: 8
                                            radius: 4
                                            color: modelData.state === "working" ? Theme.live : modelData.state === "idle" ? Theme.t4 : Theme.warn
                                        }
                                        Label { Layout.fillWidth: true; text: modelData.title || "New chat"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium; elide: Text.ElideRight }
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        leftPadding: 16
                                        text: (D.STATE_WORDS[modelData.state] || modelData.state)
                                              + (dashboard.runningModels.find((each) => each.threadId === modelData.threadId) === undefined
                                                 ? "" : " · " + dashboard.runningModels.find((each) => each.threadId === modelData.threadId).name)
                                              + dashboard.chatUsage(modelData.threadId)
                                        color: Theme.t3
                                        font.pixelSize: Theme.small
                                        elide: Text.ElideRight
                                    }
                                }
                                RowLayout {
                                    spacing: 4
                                    AppButton {
                                        size: "sm"
                                        variant: "ghost"
                                        shape: modelData.state === "paused" ? "play" : "pause"
                                        text: modelData.state === "paused" ? "Continue" : "Pause"
                                        Accessible.name: (modelData.state === "paused" ? "Continue " : "Pause ") + (modelData.title || "New chat")
                                        onClicked: dashboard.hold(modelData.threadId, modelData.state === "paused" ? "resume" : "pause")
                                    }
                                    AppButton {
                                        size: "sm"
                                        variant: "ghost"
                                        text: "Open"
                                        onClicked: dashboard.appSession.openChat(modelData.threadId, modelData.sessionFile || "")
                                    }
                                }
                            }
                            Rectangle { visible: index < dashboard.running.length - 1; Layout.fillWidth: true; Layout.topMargin: 8; height: 1; color: Theme.l2 }
                        }
                }
                }
            }
                }
                Rectangle {
                    id: tasksPart
                    Layout.fillWidth: true
                    radius: Theme.radius(8)
                    color: Theme.panel
                    border.color: Theme.l2
                    implicitHeight: tasksContent.implicitHeight + 2
                    ColumnLayout {
                        id: tasksContent
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.leftMargin: 1
                        anchors.rightMargin: 1
                        anchors.topMargin: 1
                        height: implicitHeight
                        spacing: 0
                SectionTitle { id: tasksSection; title: "Tasks"; hint: "Messages for your chats, sent in this order as each chat is free, after its window resets, or at a time." }
                    Label { visible: dashboard.tasks === null; text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; WaitProbe { name: "dashboard: tasks"; screen: "dashboard"; waiting: dashboard.tasks === null } }
                ColumnLayout {
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16; Layout.bottomMargin: 14; spacing: 4
                    Label {
                        Layout.fillWidth: true
                        visible: dashboard.tasks !== null && dashboard.tasks.tasks.filter((task) => task.state === "waiting").length === 0 && !dashboard.taskForm
                        text: "No task waits. A task is a message for a chat, sent as soon as the chat is free, after its window resets, or at a time."
                        color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                    }
                    AppButton {
                        visible: !dashboard.taskForm
                        variant: "secondary"
                        shape: "plus"
                        text: "New task"
                        onClicked: {
                            dashboard.taskProblem = ""
                            dashboard.taskDraft = ""
                            dashboard.editingTask = ""
                            dashboard.taskWhen = "free"
                            dashboard.taskAt = D.localInput(D.inAnHour(Date.now()))
                            dashboard.taskTarget = D.taskChoices(dashboard.running)[0]?.value || ""
                            dashboard.taskForm = true
                        }
                    }
                    Rectangle {
                        visible: dashboard.taskForm
                        Layout.fillWidth: true
                        Layout.leftMargin: 16
                        Layout.rightMargin: 16
                        radius: Theme.radius(8)
                        color: Theme.page
                        border.color: Theme.l2
                        implicitHeight: taskFormContent.implicitHeight + 24
                        ColumnLayout {
                            id: taskFormContent
                            anchors.fill: parent
                            anchors.margins: 12
                            spacing: 12
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 4
                                Label { text: "Message"; color: Theme.t3; font.pixelSize: Theme.small }
                                TextArea {
                                    id: taskMessage
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: 64
                                    Accessible.name: "Message"
                                    text: dashboard.taskDraft
                                    wrapMode: TextEdit.Wrap
                                    color: Theme.t1
                                    placeholderTextColor: Theme.t3
                                    selectionColor: Theme.accentFill
                                    selectedTextColor: "#ffffff"
                                    font.pixelSize: Theme.px(14)
                                    font.family: Theme.boxFont
                                    background: Rectangle {
                                        radius: Theme.radius(6)
                                        color: Theme.panel
                                        border.color: taskMessage.activeFocus ? Theme.accent : Theme.l2
                                    }
                                    onTextChanged: dashboard.taskDraft = text
                                }
                            }
                            RowLayout {
                                visible: dashboard.editingTask === ""
                                Layout.fillWidth: true
                                Layout.minimumHeight: 44
                                spacing: 8
                                Label { text: "For"; color: Theme.t1; font.pixelSize: Theme.body }
                                AppSelect {
                                    visible: D.taskChoices(dashboard.running).length > 0
                                    Layout.preferredWidth: 192
                                    model: D.taskChoices(dashboard.running)
                                    textRole: "label"
                                    valueRole: "value"
                                    currentValue: dashboard.taskTarget
                                    Accessible.name: "Chat"
                                    onActivated: dashboard.taskTarget = currentValue
                                }
                                Label {
                                    visible: D.taskChoices(dashboard.running).length === 0
                                    text: "no running chat: open one first"
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                }
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 4
                                Label { text: "It goes"; color: Theme.t3; font.pixelSize: Theme.small }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 0
                                    RadioButton {
                                        id: taskFree
                                        Layout.fillWidth: true
                                        Layout.preferredHeight: 44
                                        leftPadding: 26
                                        text: "As soon as the chat is free"
                                        font.pixelSize: Theme.body
                                        checked: dashboard.taskWhen === "free" || (dashboard.taskTarget.startsWith("new:") && dashboard.taskWhen === "reset")
                                        onClicked: dashboard.taskWhen = "free"
                                        contentItem: Label {
                                            text: taskFree.text
                                            color: Theme.t1
                                            font.pixelSize: Theme.body
                                            verticalAlignment: Text.AlignVCenter
                                        }
                                        indicator: Item {
                                            implicitWidth: 18
                                            implicitHeight: 18
                                            x: 0
                                            y: (parent.height - height) / 2
                                            Rectangle {
                                                anchors.fill: parent
                                                radius: width / 2
                                                color: "transparent"
                                                border.width: 1
                                                border.color: taskFree.checked ? Theme.accent : Theme.l3
                                            }
                                            Rectangle {
                                                visible: taskFree.checked
                                                anchors.centerIn: parent
                                                width: 8
                                                height: 8
                                                radius: 4
                                                color: Theme.accent
                                            }
                                        }
                                    }
                                    RadioButton {
                                        id: taskReset
                                        visible: !dashboard.taskTarget.startsWith("new:")
                                        Layout.fillWidth: true
                                        Layout.preferredHeight: 44
                                        leftPadding: 26
                                        text: "After its provider's 5-hour window resets"
                                        font.pixelSize: Theme.body
                                        checked: dashboard.taskWhen === "reset"
                                        onClicked: dashboard.taskWhen = "reset"
                                        contentItem: Label {
                                            text: taskReset.text
                                            color: Theme.t1
                                            font.pixelSize: Theme.body
                                            verticalAlignment: Text.AlignVCenter
                                        }
                                        indicator: Item {
                                            implicitWidth: 18
                                            implicitHeight: 18
                                            x: 0
                                            y: (parent.height - height) / 2
                                            Rectangle {
                                                anchors.fill: parent
                                                radius: width / 2
                                                color: "transparent"
                                                border.width: 1
                                                border.color: taskReset.checked ? Theme.accent : Theme.l3
                                            }
                                            Rectangle {
                                                visible: taskReset.checked
                                                anchors.centerIn: parent
                                                width: 8
                                                height: 8
                                                radius: 4
                                                color: Theme.accent
                                            }
                                        }
                                    }
                                    RadioButton {
                                        id: taskAtTime
                                        Layout.fillWidth: true
                                        Layout.preferredHeight: 44
                                        leftPadding: 26
                                        text: "At a time"
                                        font.pixelSize: Theme.body
                                        checked: dashboard.taskWhen === "at"
                                        onClicked: dashboard.taskWhen = "at"
                                        contentItem: Label {
                                            text: taskAtTime.text
                                            color: Theme.t1
                                            font.pixelSize: Theme.body
                                            verticalAlignment: Text.AlignVCenter
                                        }
                                        indicator: Item {
                                            implicitWidth: 18
                                            implicitHeight: 18
                                            x: 0
                                            y: (parent.height - height) / 2
                                            Rectangle {
                                                anchors.fill: parent
                                                radius: width / 2
                                                color: "transparent"
                                                border.width: 1
                                                border.color: taskAtTime.checked ? Theme.accent : Theme.l3
                                            }
                                            Rectangle {
                                                visible: taskAtTime.checked
                                                anchors.centerIn: parent
                                                width: 8
                                                height: 8
                                                radius: 4
                                                color: Theme.accent
                                            }
                                        }
                                    }
                                }
                                WhenPicker {
                                    visible: dashboard.taskWhen === "at"
                                    Layout.fillWidth: true
                                    Layout.leftMargin: 26
                                    value: dashboard.taskAt
                                    onPicked: (value) => dashboard.taskAt = value
                                }
                                Label {
                                    Layout.fillWidth: true
                                    text: "A task goes only while its chat is free: no turn running, not paused, not held by a usage rule. A chat's tasks go one at a time, in the order of this list."
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                    wrapMode: Text.Wrap
                                }
                            }
                            Label {
                                visible: dashboard.taskProblem !== ""
                                Layout.fillWidth: true
                                text: dashboard.taskProblem
                                color: Theme.bad
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
                            }
                            RowLayout {
                                SettingRow.Plain {
                                    filled: true
                                    text: dashboard.editingTask === "" ? "Queue it" : "Save task"
                                    enabled: !dashboard.taskSaving
                                    onClicked: dashboard.saveTask()
                                }
                                SettingRow.Plain {
                                    text: "Cancel"
                                    onClicked: {
                                        dashboard.taskDraft = ""
                                        dashboard.editingTask = ""
                                        dashboard.taskProblem = ""
                                        dashboard.taskForm = false
                                    }
                                }
                            }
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
                                        dashboard.taskAt = D.localInput(modelData.when.kind === "at" ? modelData.when.at : modelData.after || D.inAnHour(Date.now()))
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
                }
            }
                Rectangle {
                    id: todoPart
                    Layout.fillWidth: true
                    radius: Theme.radius(8)
                    color: Theme.panel
                    border.color: Theme.l2
                    implicitHeight: todoContent.implicitHeight + 2
                    ColumnLayout {
                        id: todoContent
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.leftMargin: 1
                        anchors.rightMargin: 1
                        anchors.topMargin: 1
                        height: implicitHeight
                        spacing: 0
                SectionTitle { id: todoSection; title: "To-do list"; hint: "For you and your chats' agents, kept across chats; each chat keeps its own todos too." }
                    Label { visible: dashboard.board === null; text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; WaitProbe { name: "dashboard: to-dos"; screen: "dashboard"; waiting: dashboard.board === null } }
                ColumnLayout {
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16; Layout.bottomMargin: 14; spacing: 4
                    RowLayout {
                        Layout.fillWidth: true
                        AppField {
                            id: newTodo
                            Layout.fillWidth: true
                            placeholderText: "Add a to-do"
                            Accessible.name: "New to-do"
                            text: dashboard.todoDraft
                            onTextChanged: dashboard.todoDraft = text
                        }
                        AppField {
                            Layout.preferredWidth: 200
                            placeholderText: "To the list"
                            Accessible.name: "To the list"
                            text: dashboard.todoList
                            onTextChanged: dashboard.todoList = text
                        }
                        AppButton {
                            variant: "default"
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
                        AppField {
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
                    Label {
                        visible: dashboard.board !== null && dashboard.board.items.length === 0
                        Layout.fillWidth: true
                        text: "Nothing to do. Add what's next above; your chats can add to it too."
                        color: Theme.t3
                        font.pixelSize: Theme.body
                    }
                    Repeater {
                        model: dashboard.shownTodos()
                        delegate: ColumnLayout {
                            required property var modelData
                            Layout.fillWidth: true
                            // One line as the web's row: a small box, the title with its small words, then the actions as
                            // icons. The row was a 28 px box on a line of its own with six worded actions stacked under the
                            // title (round 12).
                            RowLayout {
                                visible: dashboard.editingTodo !== modelData.id
                                Layout.fillWidth: true
                                spacing: 8
                                CheckBox {
                                    id: todoDone
                                    Layout.alignment: Qt.AlignTop
                                    Layout.topMargin: 3
                                    // Its own size: with no words and no padding a CheckBox measures 0 wide, and its box
                                    // lay over the title's first letter.
                                    implicitWidth: 14
                                    implicitHeight: 14
                                    padding: 0
                                    focusPolicy: Qt.TabFocus
                                    checked: modelData.state === "done"
                                    Accessible.name: "Done: " + modelData.title
                                    onToggled: dashboard.calls.call(
                                        "A0.todos",
                                        "update",
                                        { id: modelData.id, state: checked ? "done" : "open" },
                                        () => dashboard.read(),
                                        (words) => dashboard.problem = words,
                                    )
                                    indicator: Rectangle {
                                        implicitWidth: 14
                                        implicitHeight: 14
                                        radius: Theme.radius(4)
                                        color: todoDone.checked ? Theme.accentFill : "transparent"
                                        border.color: todoDone.checked ? Theme.accentFill : todoDone.visualFocus ? Theme.accent : Theme.l3
                                        Icon { anchors.centerIn: parent; visible: todoDone.checked; shape: "check"; size: 12; color: "#ffffff" }
                                    }
                                    contentItem: Item {}
                                }
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 2
                                    Label {
                                        Layout.fillWidth: true
                                        text: modelData.title
                                        color: modelData.state === "done" || modelData.state === "dropped" ? Theme.t3 : Theme.t1
                                        font.strikeout: modelData.state === "done" || modelData.state === "dropped"
                                        font.pixelSize: Theme.body
                                        wrapMode: Text.Wrap
                                    }
                                    Label {
                                        visible: text !== ""
                                        Layout.fillWidth: true
                                        text: D.todoNote(modelData)
                                        color: D.todoOverdue(modelData) ? Theme.bad : modelData.state === "doing" ? Theme.accentInk : Theme.t3
                                        font.pixelSize: Theme.small
                                        wrapMode: Text.Wrap
                                    }
                                    Label {
                                        visible: modelData.chat !== null
                                        text: modelData.chat === null ? "" : "Open " + (modelData.chat.title === null ? "its chat" : "“" + modelData.chat.title + "”")
                                        color: Theme.accentInk
                                        font.pixelSize: Theme.small
                                        font.underline: todoChatMouse.containsMouse
                                        Accessible.role: Accessible.Link
                                        MouseArea {
                                            id: todoChatMouse
                                            anchors.fill: parent
                                            hoverEnabled: true
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: if (modelData.chat !== null) dashboard.appSession.openChat(modelData.chat.threadId, "")
                                        }
                                    }
                                }
                                AppButton {
                                    visible: modelData.state === "open" || modelData.state === "doing"
                                    Layout.alignment: Qt.AlignTop
                                    size: "xs"
                                    variant: "ghost"
                                    shape: modelData.state === "doing" ? "square" : "play"
                                    Accessible.name: modelData.state === "doing" ? "Stop doing it" : "Start it"
                                    ToolTip.visible: hovered
                                    ToolTip.delay: 500
                                    ToolTip.text: Accessible.name
                                    onClicked: dashboard.calls.call(
                                        "A0.todos",
                                        "update",
                                        { id: modelData.id, state: modelData.state === "doing" ? "open" : "doing" },
                                        () => dashboard.read(),
                                        (words) => dashboard.problem = words,
                                    )
                                }
                                AppButton {
                                    Layout.alignment: Qt.AlignTop
                                    size: "xs"
                                    variant: "ghost"
                                    shape: "arrow-up"
                                    Accessible.name: "Move up: " + modelData.title
                                    ToolTip.visible: hovered
                                    ToolTip.delay: 500
                                    ToolTip.text: "Move up"
                                    enabled: dashboard.board.items.findIndex((item) => item.id === modelData.id) > 0
                                    onClicked: {
                                        const at = dashboard.board.items.findIndex((item) => item.id === modelData.id)
                                        if (at > 0) dashboard.calls.call("A0.todos", "move", { id: modelData.id, before: dashboard.board.items[at - 1].id }, () => dashboard.read(), (words) => dashboard.problem = words)
                                    }
                                }
                                AppButton {
                                    Layout.alignment: Qt.AlignTop
                                    size: "xs"
                                    variant: "ghost"
                                    shape: "arrow-down"
                                    Accessible.name: "Move down: " + modelData.title
                                    ToolTip.visible: hovered
                                    ToolTip.delay: 500
                                    ToolTip.text: "Move down"
                                    enabled: dashboard.board.items.findIndex((item) => item.id === modelData.id) < dashboard.board.items.length - 1
                                    onClicked: {
                                        const at = dashboard.board.items.findIndex((item) => item.id === modelData.id)
                                        if (at >= 0) dashboard.calls.call("A0.todos", "move", { id: modelData.id, before: dashboard.board.items[at + 2] ? dashboard.board.items[at + 2].id : null }, () => dashboard.read(), (words) => dashboard.problem = words)
                                    }
                                }
                                AppButton {
                                    Layout.alignment: Qt.AlignTop
                                    size: "xs"
                                    variant: "ghost"
                                    shape: "pencil"
                                    Accessible.name: "Edit " + modelData.title
                                    ToolTip.visible: hovered
                                    ToolTip.delay: 500
                                    ToolTip.text: "Edit"
                                    onClicked: {
                                        dashboard.editingTodo = modelData.id
                                        dashboard.todoEditTitle = modelData.title
                                        dashboard.todoEditNotes = modelData.notes
                                        dashboard.todoEditList = modelData.list
                                        dashboard.todoEditDue = modelData.due || ""
                                        dashboard.todoEditState = modelData.state
                                    }
                                }
                                AppButton {
                                    Layout.alignment: Qt.AlignTop
                                    size: "xs"
                                    variant: "ghost"
                                    shape: "trash"
                                    Accessible.name: "Remove " + modelData.title
                                    ToolTip.visible: hovered
                                    ToolTip.delay: 500
                                    ToolTip.text: "Remove"
                                    onClicked: dashboard.calls.call("A0.todos", "remove", { id: modelData.id }, () => dashboard.read(), (words) => dashboard.problem = words)
                                }
                            }
                            AppField {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                text: dashboard.editingTodo === modelData.id ? dashboard.todoEditTitle : modelData.title
                                Accessible.name: "To-do title"
                                onTextChanged: if (dashboard.editingTodo === modelData.id) dashboard.todoEditTitle = text
                            }
                            AppArea {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                Layout.preferredHeight: 72
                                placeholderText: "Notes"
                                Accessible.name: "Notes"
                                text: dashboard.todoEditNotes
                                onTextChanged: dashboard.todoEditNotes = text
                            }
                            AppField {
                                visible: dashboard.editingTodo === modelData.id
                                Layout.fillWidth: true
                                placeholderText: "List"
                                Accessible.name: "List"
                                text: dashboard.todoEditList
                                onTextChanged: dashboard.todoEditList = text
                            }
                            AppField {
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
                        }
                    }
                }
                ColumnLayout {
                    visible: dashboard.todoChanges.length > 0
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.topMargin: 8
                    spacing: 2
                    Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                    // The newest change with its Undo, then Copy as Markdown and All changes, as the web's list
                    // (round 14: Qt's list had none of them).
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            text: dashboard.todoChanges.length === 0 ? ""
                                : D.todoChangeLine(dashboard.todoChanges[0]) + " at " + Qt.formatTime(new Date(dashboard.todoChanges[0].at), "hh:mm AP")
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            wrapMode: Text.Wrap
                        }
                        AppButton { size: "xs"; variant: "ghost"; text: "Undo"; onClicked: dashboard.undoTodo(dashboard.todoChanges[0]) }
                        AppButton { size: "xs"; variant: "ghost"; text: dashboard.todoCopied ? "Copied" : "Copy as Markdown"; onClicked: dashboard.copyTodos() }
                        AppButton {
                            size: "xs"
                            variant: "ghost"
                            text: dashboard.todoHistoryOpen ? "Hide the changes" : "All changes"
                            onClicked: dashboard.todoHistoryOpen = !dashboard.todoHistoryOpen
                        }
                    }
                    Repeater {
                        model: dashboard.todoHistoryOpen ? dashboard.todoChanges.slice(0, 50) : []
                        delegate: RowLayout {
                            required property var modelData
                            Layout.fillWidth: true
                            spacing: 8
                            Label {
                                Layout.fillWidth: true
                                text: D.todoChangeLine(modelData)
                                color: Theme.t2
                                font.pixelSize: Theme.small
                                elide: Text.ElideRight
                            }
                            Label { text: Qt.formatTime(new Date(modelData.at), "hh:mm AP"); color: Theme.t3; font.pixelSize: Theme.small }
                            AppButton {
                                size: "xs"
                                variant: "ghost"
                                text: "Undo"
                                Accessible.name: "Undo: " + D.todoChangeLine(modelData)
                                onClicked: dashboard.undoTodo(modelData)
                            }
                        }
                    }
                }
                Rectangle { Layout.fillWidth: true; Layout.topMargin: 8; height: 1; color: Theme.l2 }
                RowLayout {
                    visible: dashboard.todoMirror !== null
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    spacing: 8
                    Label { Layout.fillWidth: true; text: "Copy in SiYuan: " + dashboard.todoMirrorWords(); color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                    AppButton {
                        size: "xs"
                        variant: "ghost"
                        text: dashboard.mirrorOpen ? "Close" : dashboard.todoMirror !== null && dashboard.todoMirror.target !== null ? "Change" : "Set it up"
                        onClicked: dashboard.mirrorOpen = !dashboard.mirrorOpen
                    }
                }
                Rectangle {
                    visible: dashboard.mirrorOpen
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.bottomMargin: 16
                    radius: Theme.radius(6)
                    color: Theme.raise
                    border.color: Theme.l2
                    implicitHeight: mirrorForm.implicitHeight + 24
                    ColumnLayout {
                        id: mirrorForm
                        anchors.fill: parent
                        anchors.margins: 12
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            text: "The list is copied to the end of a SiYuan page as one block, rewritten after each change; ticks made there count here. The API token is in SiYuan's Settings, under About; it stays on this server."
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            wrapMode: Text.Wrap
                        }
                        Label { text: "SiYuan's address"; color: Theme.t3; font.pixelSize: Theme.small }
                        AppField { Layout.fillWidth: true; text: dashboard.mirrorAddress; onTextChanged: dashboard.mirrorAddress = text }
                        Label { text: "API token"; color: Theme.t3; font.pixelSize: Theme.small }
                        AppField {
                            Layout.fillWidth: true
                            echoMode: TextInput.Password
                            autoScroll: false
                            placeholderText: dashboard.todoMirror !== null && dashboard.todoMirror.tokenSaved ? "Saved; type a new one to change it" : ""
                            text: dashboard.mirrorToken
                            onTextChanged: dashboard.mirrorToken = text
                        }
                        Label { Layout.fillWidth: true; text: "The page's id (its block id, as Copy ID gives it)"; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                        AppField { Layout.fillWidth: true; placeholderText: "20240101120000-abcdefg"; text: dashboard.mirrorTarget; onTextChanged: dashboard.mirrorTarget = text }
                        RowLayout {
                            AppButton {
                                size: "sm"
                                text: dashboard.mirrorSaving ? "Writing…" : "Save and write it"
                                enabled: !dashboard.mirrorSaving && dashboard.mirrorAddress.trim() !== "" && dashboard.mirrorTarget.trim() !== "" && (dashboard.todoMirror.tokenSaved || dashboard.mirrorToken.trim() !== "")
                                onClicked: dashboard.saveTodoMirror()
                            }
                            AppButton { size: "sm"; variant: "ghost"; visible: dashboard.todoMirror !== null && dashboard.todoMirror.target !== null; text: "Turn it off"; onClicked: dashboard.turnOffTodoMirror() }
                        }
                    }
                }
                }
            }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.preferredWidth: 0
                    Layout.horizontalStretchFactor: 100
                    Layout.alignment: Qt.AlignTop
                    spacing: 16
                Rectangle {
                    id: usagePart
                    Layout.fillWidth: true
                    radius: Theme.radius(8)
                    color: Theme.panel
                    border.color: Theme.l2
                    implicitHeight: usageContent.implicitHeight + 2
                    ColumnLayout {
                        id: usageContent
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.leftMargin: 1
                        anchors.rightMargin: 1
                        anchors.topMargin: 1
                        height: implicitHeight
                        spacing: 0
                SectionTitle { id: usageSection; title: "Usage windows"; hint: "Your accounts' windows as omp reports them." }
                Label {
                    visible: dashboard.limits === null
                    Layout.leftMargin: 16
                    text: "Reading…"
                    WaitProbe { name: "dashboard: your accounts"; screen: "dashboard"; waiting: dashboard.limits === null }
                    color: Theme.t3
                    font.pixelSize: Theme.body
                }
                Label {
                    visible: dashboard.limits !== null && dashboard.limits.state === "ready" && dashboard.limits.providers.length === 0
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    text: "omp reports no usage limits for your accounts."
                    color: Theme.t3
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
                Label {
                    visible: dashboard.limits !== null && dashboard.limits.state === "ready"
                    Layout.leftMargin: 16
                    text: dashboard.limits === null || dashboard.limits.state !== "ready" ? "" : "Updated " + Qt.formatDateTime(new Date(dashboard.limits.fetchedAt), "hh:mm AP")
                    color: Theme.t3
                    font.pixelSize: Theme.small
                }
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                SectionTitle { title: "Over the day"; hint: "Each window's use over the last day, from the server's readings." }
                Label {
                    visible: dashboard.history === null
                    Layout.fillWidth: true; Layout.leftMargin: 16
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body
                    WaitProbe { name: "dashboard: windows over the day"; screen: "dashboard"; waiting: dashboard.history === null }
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
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                SectionTitle { title: "Each chat's part"; hint: "Each provider's 5-hour window, split among the chats that used it." }
                Label {
                    visible: dashboard.shares === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body
                    WaitProbe { name: "dashboard: chat parts"; screen: "dashboard"; waiting: dashboard.shares === null }
                    Layout.leftMargin: 16
                }
                Label {
                    Layout.fillWidth: true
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
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                SectionTitle { title: "Pace"; hint: "From the server's readings of the last hour." }
                Label {
                    visible: dashboard.usagePace === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                    WaitProbe { name: "dashboard: pace"; screen: "dashboard"; waiting: dashboard.usagePace === null }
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
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                SectionTitle { title: "Rules"; hint: "Pause chats while a condition holds, and continue them once none does." }
                Label {
                    visible: dashboard.usageRules === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                    WaitProbe { name: "dashboard: usage rules"; screen: "dashboard"; waiting: dashboard.usageRules === null }
                }
                Label {
                    Layout.fillWidth: true
                    visible: dashboard.usageRules !== null && dashboard.usageRules.rules.length === 0
                    text: "No rules yet. A rule pauses the chats you pick, or every chat on a provider, while a condition holds: a window's use, the pace, or the hours of the day."
                    color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                    Layout.leftMargin: 16; Layout.rightMargin: 16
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
                        // On or off as the web's row, a switch: Basic's CheckBox drew a large white box here (round 12).
                        AppSwitch {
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
                // The rule editor as the web's: its name; the conditions, each with a switch; how a provider's accounts
                // count; who it pauses. Qt had the name and the 5-hour percent only (round 12).
                ColumnLayout {
                    visible: dashboard.ruleForm
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                    spacing: 4
                    Label { text: "Name"; color: Theme.t3; font.pixelSize: Theme.small }
                    AppField {
                        Layout.fillWidth: true
                        Accessible.name: "Name"
                        maximumLength: 120
                        text: dashboard.ruleName
                        onTextChanged: dashboard.ruleName = text
                    }
                    Label { Layout.topMargin: 8; text: "Pause when any of these holds"; color: Theme.t3; font.pixelSize: Theme.small }
                    Repeater {
                        model: [
                            { key: "fiveHour", label: "the 5-hour window is at", field: "5-hour window percent", unit: "%" },
                            { key: "weekly", label: "the weekly window is at", field: "Weekly window percent", unit: "%" },
                            { key: "pace", label: "the pace would pass", field: "Pace percent", unit: "% at the 5-hour window's reset" }
                        ]
                        delegate: Flow {
                            id: condition
                            required property var modelData
                            readonly property bool on: modelData.key === "fiveHour" ? dashboard.ruleFiveHourOn : modelData.key === "weekly" ? dashboard.ruleWeeklyOn : dashboard.rulePaceOn
                            Layout.fillWidth: true
                            spacing: 8
                            AppSwitch {
                                height: 36
                                checked: condition.on
                                Accessible.name: condition.modelData.label
                                onToggled: {
                                    if (condition.modelData.key === "fiveHour") dashboard.ruleFiveHourOn = checked
                                    else if (condition.modelData.key === "weekly") dashboard.ruleWeeklyOn = checked
                                    else dashboard.rulePaceOn = checked
                                }
                            }
                            Label { height: 36; verticalAlignment: Text.AlignVCenter; text: condition.modelData.label; color: Theme.t1; font.pixelSize: Theme.body }
                            AppField {
                                visible: condition.on
                                width: 56
                                Accessible.name: condition.modelData.field
                                inputMethodHints: Qt.ImhDigitsOnly
                                text: condition.modelData.key === "fiveHour" ? dashboard.ruleFiveHour : condition.modelData.key === "weekly" ? dashboard.ruleWeekly : dashboard.rulePace
                                onTextChanged: {
                                    if (condition.modelData.key === "fiveHour") dashboard.ruleFiveHour = text
                                    else if (condition.modelData.key === "weekly") dashboard.ruleWeekly = text
                                    else dashboard.rulePace = text
                                }
                            }
                            Label { visible: condition.on; height: 36; verticalAlignment: Text.AlignVCenter; text: condition.modelData.unit; color: Theme.t3; font.pixelSize: Theme.body }
                        }
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 8
                        AppSwitch { height: 36; checked: dashboard.ruleHoursOn; Accessible.name: "the clock is between"; onToggled: dashboard.ruleHoursOn = checked }
                        Label { height: 36; verticalAlignment: Text.AlignVCenter; text: "the clock is between"; color: Theme.t1; font.pixelSize: Theme.body }
                        AppField { visible: dashboard.ruleHoursOn; width: 72; Accessible.name: "From"; placeholderText: "08:00"; inputMask: "99:99"; text: dashboard.ruleFrom; onTextChanged: dashboard.ruleFrom = text }
                        Label { visible: dashboard.ruleHoursOn; height: 36; verticalAlignment: Text.AlignVCenter; text: "and"; color: Theme.t3; font.pixelSize: Theme.body }
                        AppField { visible: dashboard.ruleHoursOn; width: 72; Accessible.name: "To"; placeholderText: "23:00"; inputMask: "99:99"; text: dashboard.ruleTo; onTextChanged: dashboard.ruleTo = text }
                    }
                    Label {
                        Layout.fillWidth: true
                        text: "A chat pauses at its next step and continues once none of these holds any more. A chat you resume by hand runs on until the condition next starts."
                        color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                    }
                    Label { Layout.topMargin: 8; text: "A provider with two or more accounts counts"; color: Theme.t3; font.pixelSize: Theme.small }
                    ButtonGroup { id: ruleAccountsGroup }
                    AppRadio { Layout.fillWidth: true; ButtonGroup.group: ruleAccountsGroup; text: "Its fullest account"; checked: !dashboard.ruleTogether; onClicked: dashboard.ruleTogether = false }
                    AppRadio { Layout.fillWidth: true; ButtonGroup.group: ruleAccountsGroup; text: "All its accounts together"; checked: dashboard.ruleTogether; onClicked: dashboard.ruleTogether = true }
                    Label {
                        Layout.fillWidth: true
                        text: "Together, a window is as full as its accounts added up: 1.02 of 2 used is 51%. The pace follows the fullest account either way."
                        color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                    }
                    Label { Layout.topMargin: 8; text: "The chats it pauses"; color: Theme.t3; font.pixelSize: Theme.small }
                    ButtonGroup { id: ruleChatsGroup }
                    AppRadio { Layout.fillWidth: true; ButtonGroup.group: ruleChatsGroup; text: "The chats I pick"; checked: !dashboard.ruleEveryChat; onClicked: dashboard.ruleEveryChat = false }
                    AppRadio { Layout.fillWidth: true; ButtonGroup.group: ruleChatsGroup; text: "Every chat, also those started later"; checked: dashboard.ruleEveryChat; onClicked: dashboard.ruleEveryChat = true }
                    RowLayout {
                        spacing: 8
                        Label { text: "Running a model of"; color: Theme.t1; font.pixelSize: Theme.body }
                        AppSelect {
                            id: ruleProviderSelect
                            Layout.preferredWidth: 180
                            Accessible.name: "Provider"
                            // Any provider, then those the accounts report, and the rule's own when they no longer do.
                            readonly property var ids: {
                                const reported = dashboard.limits !== null && dashboard.limits.state === "ready" ? dashboard.limits.providers.map((each) => each.providerId) : []
                                if (dashboard.ruleProvider !== "" && reported.indexOf(dashboard.ruleProvider) === -1) reported.push(dashboard.ruleProvider)
                                return [""].concat(reported)
                            }
                            model: ids.map((id) => id === "" ? "any provider" : id)
                            currentIndex: Math.max(0, ids.indexOf(dashboard.ruleProvider))
                            onActivated: (index) => dashboard.ruleProvider = ids[index]
                        }
                    }
                    Label {
                        visible: !dashboard.ruleEveryChat && dashboard.ruleListed().length === 0
                        text: "No chat is running now."
                        color: Theme.t3; font.pixelSize: Theme.body
                    }
                    Repeater {
                        model: dashboard.ruleEveryChat ? [] : dashboard.ruleListed()
                        delegate: AppCheck {
                            required property var modelData
                            Layout.fillWidth: true
                            text: D.chatName(modelData, dashboard.running || [])
                            checked: dashboard.ruleChats.indexOf(modelData) !== -1
                            onToggled: dashboard.ruleChats = checked
                                ? dashboard.ruleChats.concat([modelData])
                                : dashboard.ruleChats.filter((each) => each !== modelData)
                        }
                    }
                    RowLayout {
                        Layout.topMargin: 4
                        SettingRow.Plain { filled: true; text: "Save rule"; onClicked: dashboard.saveRule() }
                        SettingRow.Plain { text: "Cancel"; onClicked: { dashboard.ruleForm = false; dashboard.ruleDraft = null } }
                    }
                }
                AppButton {
                    visible: !dashboard.ruleForm
                    Layout.leftMargin: 16
                    size: "sm"
                    variant: "secondary"
                    shape: "plus"
                    text: "New rule"
                    onClicked: dashboard.editRule(null)
                }
                Label { visible: dashboard.usageRules !== null; text: dashboard.usageRules === null ? "" : "Hours are the server's time (" + dashboard.usageRules.timeZone + ")."; color: Theme.t3; font.pixelSize: Theme.small; Layout.leftMargin: 16 }
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                SectionTitle { title: "Queue"; hint: "The chats the rules hold, in the order they continue." }
                Label {
                    visible: dashboard.usageQueue === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                    WaitProbe { name: "dashboard: usage queue"; screen: "dashboard"; waiting: dashboard.usageQueue === null }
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
                    Layout.fillWidth: true
                    visible: dashboard.usageQueue !== null && dashboard.usageQueue.chats.length > 0
                    text: "Chats continue in this order, one at a time, three minutes apart. Skip leaves a chat paused for you to resume."
                    color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap; Layout.leftMargin: 16
                }
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                SectionTitle { title: "Activity"; hint: "What the rules did, newest first." }
                Label {
                    visible: dashboard.usageActivity === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                    WaitProbe { name: "dashboard: usage activity"; screen: "dashboard"; waiting: dashboard.usageActivity === null }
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
                }
            }
                Rectangle {
                    id: statisticsPart
                    Layout.fillWidth: true
                    radius: Theme.radius(8)
                    color: Theme.panel
                    border.color: Theme.l2
                    implicitHeight: statisticsContent.implicitHeight + 2
                    ColumnLayout {
                        id: statisticsContent
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.leftMargin: 1
                        anchors.rightMargin: 1
                        anchors.topMargin: 1
                        height: implicitHeight
                        spacing: 0
                        SectionTitle { id: statisticsSection; title: "Statistics"; hint: "omp's own statistics, as /stats shows them: in brief here; the full page adds tools, errors and traces." }
                        Rectangle {
                            Layout.preferredWidth: 188
                            Layout.preferredHeight: 30
                            Layout.leftMargin: 16
                            Layout.alignment: Qt.AlignLeft
                            radius: Theme.radius(8)
                            color: "transparent"
                            border.color: Theme.l2
                            Accessible.name: "Over the last"
                            RowLayout {
                                anchors.fill: parent
                                anchors.margins: 2
                                spacing: 2
                                AppButton {
                                    size: "xs"
                                    variant: dashboard.statsRange === "24h" ? "secondary" : "ghost"
                                    text: "24 hours"
                                    onClicked: { dashboard.statsRange = "24h"; dashboard.statsDetail = null; dashboard.readStatsDetail() }
                                }
                                AppButton {
                                    size: "xs"
                                    variant: dashboard.statsRange === "7d" ? "secondary" : "ghost"
                                    text: "7 days"
                                    onClicked: { dashboard.statsRange = "7d"; dashboard.statsDetail = null; dashboard.readStatsDetail() }
                                }
                                AppButton {
                                    size: "xs"
                                    variant: dashboard.statsRange === "30d" ? "secondary" : "ghost"
                                    text: "30 days"
                                    onClicked: { dashboard.statsRange = "30d"; dashboard.statsDetail = null; dashboard.readStatsDetail() }
                                }
                            }
                        }
                        Label {
                            WaitProbe { name: "dashboard: statistics of a span"; screen: "dashboard"; waiting: dashboard.statsDetail === null }
                            Layout.fillWidth: true
                            visible: dashboard.statsDetail === null
                            text: "Reading omp's statistics… The first time, omp reads every chat: it can take a minute."
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            wrapMode: Text.Wrap
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                        }
                        GridLayout {
                            visible: dashboard.statsDetail !== null
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            rowSpacing: 12
                            columnSpacing: 12
                            columns: width >= 672 ? 3 : 2
                            DashboardTile { compact: true; title: "Requests"; value: dashboard.statsDetail === null ? "…" : Qt.locale("en_US").toString(dashboard.statsDetail.totals.requests); note: "" }
                            DashboardTile { compact: true; title: "Cost"; value: dashboard.statsDetail === null ? "…" : D.dollars(dashboard.statsDetail.totals.cost); note: "" }
                            DashboardTile { compact: true; title: "Tokens in / out"; value: dashboard.statsDetail === null ? "…" : D.compact(dashboard.statsDetail.totals.inputTokens + dashboard.statsDetail.totals.cacheReadTokens) + " / " + D.compact(dashboard.statsDetail.totals.outputTokens); note: "" }
                            DashboardTile { compact: true; title: "Read from the cache"; value: dashboard.statsDetail === null ? "…" : D.percent(dashboard.statsDetail.totals.cacheRate); note: "" }
                            DashboardTile { compact: true; title: "Failed"; value: dashboard.statsDetail === null ? "…" : D.percent(dashboard.statsDetail.totals.errorRate); note: "" }
                            DashboardTile { compact: true; title: "A reply takes"; value: dashboard.statsDetail === null ? "…" : D.durationWords(dashboard.statsDetail.totals.averageDuration); note: "" }
                        }
                        Canvas {
                            id: statsChart
                            visible: dashboard.statsDetail !== null && dashboard.statsDetail.buckets.length > 0
                            Layout.fillWidth: true
                            Layout.preferredHeight: 160
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.topMargin: 12
                            Accessible.role: Accessible.Graphic
                            Accessible.name: "Cost per " + (dashboard.statsRange === "24h" ? "hour" : "day")
                            // Where the bars start and how wide each is, from the last paint, for the hover's bar.
                            property real plotLeft: 0
                            property real plotBar: 0
                            property int hovered: -1
                            onPaint: {
                                const ctx = getContext("2d")
                                ctx.clearRect(0, 0, width, height)
                                if (dashboard.statsDetail === null || dashboard.statsDetail.buckets.length === 0) return
                                const buckets = dashboard.statsDetail.buckets
                                let highest = 0
                                for (const bucket of buckets) highest = Math.max(highest, bucket.cost)
                                const ticks = highest > 0 ? 4 : 1
                                ctx.font = `${Theme.small}px sans-serif`
                                // The axis as wide as its widest label: a fixed 56 px cut "under $0.01" (round 12).
                                const labels = []
                                for (let i = 0; i <= ticks; i++) labels.push(D.axisDollars(highest * i / ticks, highest))
                                let left = 24
                                for (const label of labels) left = Math.max(left, Math.ceil(ctx.measureText(label).width) + 14)
                                const right = 8
                                const top = 8
                                const bottom = 24
                                const plotWidth = Math.max(0, width - left - right)
                                const plotHeight = Math.max(0, height - top - bottom)
                                ctx.textAlign = "right"
                                ctx.textBaseline = "middle"
                                ctx.fillStyle = Theme.t3
                                ctx.strokeStyle = Theme.l2
                                ctx.lineWidth = 1
                                for (let i = 0; i <= ticks; i++) {
                                    const ratio = i / ticks
                                    const y = top + plotHeight * (1 - ratio)
                                    ctx.beginPath()
                                    ctx.moveTo(left, y)
                                    ctx.lineTo(width - right, y)
                                    ctx.stroke()
                                    ctx.fillText(labels[i], left - 8, y)
                                }
                                const barWidth = plotWidth / buckets.length
                                plotLeft = left
                                plotBar = barWidth
                                for (let i = 0; i < buckets.length; i++) {
                                    const barHeight = highest === 0 ? 0 : buckets[i].cost / highest * plotHeight
                                    ctx.fillStyle = i === hovered ? Theme.accentInk : Theme.accent
                                    if (barHeight > 0)
                                        ctx.fillRect(left + i * barWidth + barWidth * 0.15, top + plotHeight - barHeight, Math.max(1, barWidth * 0.7), barHeight)
                                }
                                ctx.fillStyle = Theme.t3
                                const labelStep = Math.max(1, Math.ceil(72 / Math.max(1, barWidth)))
                                ctx.textAlign = "center"
                                ctx.textBaseline = "alphabetic"
                                for (let i = 0; i < buckets.length; i += labelStep) {
                                    const pattern = dashboard.statsRange === "24h" ? "hh:mm AP" : "ddd d MMM"
                                    ctx.fillText(Qt.formatDateTime(new Date(buckets[i].at), pattern), left + (i + 0.5) * barWidth, height - 3)
                                }
                            }
                            Connections { target: dashboard; function onStampChanged() { statsChart.requestPaint() } }
                            onHoveredChanged: requestPaint()
                            // A bar under the pointer says its day (or hour), cost and requests, as the web's chart does.
                            MouseArea {
                                id: statsHover
                                anchors.fill: parent
                                hoverEnabled: true
                                acceptedButtons: Qt.NoButton
                                onPositionChanged: (mouse) => {
                                    const count = dashboard.statsDetail === null ? 0 : dashboard.statsDetail.buckets.length
                                    const at = statsChart.plotBar > 0 ? Math.floor((mouse.x - statsChart.plotLeft) / statsChart.plotBar) : -1
                                    statsChart.hovered = at >= 0 && at < count ? at : -1
                                }
                                onExited: statsChart.hovered = -1
                            }
                            ToolTip {
                                readonly property var bucket: statsChart.hovered < 0 || dashboard.statsDetail === null ? null
                                    : dashboard.statsDetail.buckets[statsChart.hovered] ?? null
                                visible: bucket !== null
                                x: Math.min(statsChart.width - width, Math.max(0, statsChart.plotLeft + (statsChart.hovered + 0.5) * statsChart.plotBar - width / 2))
                                y: -height - 4
                                text: bucket === null ? ""
                                    : Qt.formatDateTime(new Date(bucket.at), dashboard.statsRange === "24h" ? "ddd d MMM, hh:mm AP" : "ddd d MMM")
                                      + "\n" + D.dollars(bucket.cost) + " · " + D.requestWords(bucket.requests)
                            }
                        }
                        Label {
                            visible: dashboard.statsDetail !== null && dashboard.statsDetail.buckets.length > 0
                            text: dashboard.statsRange === "30d" || dashboard.statsRange === "7d" ? "Cost per day, the days from midnight UTC, as omp counts them." : "Cost per hour."
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            Layout.leftMargin: 16
                        }
                        RowLayout {
                            visible: dashboard.statsDetail !== null && dashboard.statsDetail.models.length > 0
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Label { Layout.fillWidth: true; text: "Model"; color: Theme.t2; font.pixelSize: Theme.small }
                            Label { Layout.preferredWidth: 72; text: "Requests"; color: Theme.t2; font.pixelSize: Theme.small; horizontalAlignment: Text.AlignRight }
                            Label { Layout.preferredWidth: 84; text: "Cost"; color: Theme.t2; font.pixelSize: Theme.small; horizontalAlignment: Text.AlignRight }
                        }
                        Repeater {
                            model: dashboard.statsDetail === null ? [] : dashboard.statsDetail.models
                            delegate: ColumnLayout {
                                id: statsModelRow
                                required property var modelData
                                required property int index
                                readonly property real topCost: dashboard.statsDetail.models.length === 0 ? 0 : dashboard.statsDetail.models[0].cost
                                Layout.fillWidth: true
                                Layout.leftMargin: 16
                                Layout.rightMargin: 16
                                spacing: 3
                                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                                RowLayout {
                                    Layout.fillWidth: true
                                    ColumnLayout {
                                        Layout.fillWidth: true
                                        spacing: 2
                                        Label { Layout.fillWidth: true; text: statsModelRow.modelData.model; color: Theme.t1; font.pixelSize: Theme.small; elide: Text.ElideRight }
                                        Rectangle {
                                            Layout.fillWidth: true
                                            Layout.preferredHeight: 4
                                            color: "transparent"
                                            Rectangle {
                                                width: parent.width * (statsModelRow.topCost <= 0 ? 0 : statsModelRow.modelData.cost / statsModelRow.topCost)
                                                height: parent.height
                                                radius: 2
                                                // Qt.hsla, not a CSS "hsl(…)" string: a color property does not read
                                                // those and drew the bar black (round 12). The canvases' own strings work.
                                                color: Qt.hsla(((statsModelRow.index * 67) % 360) / 360, 0.6, 0.52, 1)
                                            }
                                        }
                                    }
                                    Label { Layout.preferredWidth: 72; text: Qt.locale("en_US").toString(statsModelRow.modelData.requests); color: Theme.t2; font.pixelSize: Theme.small; horizontalAlignment: Text.AlignRight }
                                    // As wide as "under $0.01", which at 64 px ran over the requests beside it (round 12).
                                    Label { Layout.preferredWidth: 84; text: D.dollars(statsModelRow.modelData.cost); color: Theme.t1; font.pixelSize: Theme.small; horizontalAlignment: Text.AlignRight }
                                }
                            }
                        }
                        AppButton {
                            Layout.leftMargin: 16
                            Layout.bottomMargin: 16
                            variant: "secondary"
                            shape: "external-link"
                            text: dashboard.statsStarting ? "Starting omp's statistics…" : dashboard.statsShare === null ? "Show omp's statistics" : "Open omp's statistics"
                            onClicked: dashboard.openStats()
                        }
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
        Layout.topMargin: 16
        Layout.leftMargin: 16
        Layout.rightMargin: 16
        // The web's Section: `gap-3` between its title block and what it holds; `gap-0.5` inside the block.
        Layout.bottomMargin: 12
        spacing: 2
        Label { text: parent.title; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium }
        Label { Layout.fillWidth: true; text: parent.hint; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
    }

    component DashboardTile: Rectangle {
        property string title
        property string value
        property string note
        property color valueInk: Theme.t1
        property bool compact: false
        Layout.fillWidth: true
        implicitHeight: compact ? tileColumn.implicitHeight : tileColumn.implicitHeight + 20
        radius: compact ? 0 : Theme.radius(8)
        color: compact ? "transparent" : Theme.panel
        border.color: compact ? "transparent" : Theme.l2
        ColumnLayout {
            id: tileColumn
            anchors.fill: parent
            anchors.leftMargin: parent.parent.compact ? 0 : 12
            anchors.rightMargin: parent.parent.compact ? 0 : 12
            anchors.topMargin: parent.parent.compact ? 0 : 10
            anchors.bottomMargin: parent.parent.compact ? 0 : 10
            spacing: 2
            Label { text: parent.parent.title; color: Theme.t3; font.pixelSize: Theme.small }
            Label { text: parent.parent.value; color: parent.parent.valueInk; font.pixelSize: parent.parent.compact ? Math.round(16 * Theme.rem) : Math.round(20 * Theme.rem); font.weight: Font.Medium; elide: Text.ElideRight }
            Label { visible: !parent.parent.compact && parent.parent.note !== ""; text: parent.parent.note; color: Theme.t3; font.pixelSize: Theme.small; elide: Text.ElideRight }
        }
    }
}
