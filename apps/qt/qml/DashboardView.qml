import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "dashboard.mjs" as D
import "threads.mjs" as T
import "pressed.mjs" as Pressed
import "mdblocks.mjs" as Md

// Dashboard: overview, chats, questions, tasks, to-dos and usage, read from the same server ports as the web page.
Item {
    id: dashboard
    objectName: "dashboard"
    property var appSession
    /** How many of omp's own questions stop a chat. */
    property int stops: 0
    /** The person wants to answer what every chat asks, one at a time. */
    signal questionsWanted()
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
    /** The to-do list as the server had it, and with what was pressed since. */
    property var boardRead: null
    readonly property var board: {
        const presses = Pressed.pressesOf(session.presses, "todos")
        return boardRead === null || presses.length === 0 ? boardRead
            : Object.assign({}, boardRead, { items: Pressed.pressedItems(boardRead.items, presses, D.changedTodo) })
    }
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
    // The first chat to begin with, also where the form is open before the chats are read.
    readonly property string firstTarget: D.taskChoices(running)[0]?.value ?? ""
    onFirstTargetChanged: if (taskForm && taskTarget === "") taskTarget = firstTarget
    /** The task whose form is open, as it was then; null for a new one. */
    property var editedTask: null
    /** Why it does not wait any more: what is written in its form, which stays, can only go as a new one. */
    readonly property string taskLeft: editedTask === null || tasks === null || waitingTasks.some((task) => task.id === editedTask.id) ? ""
        : doneTasks.some((task) => task.id === editedTask.id) ? "This task was sent meanwhile, as it was before."
        : "This task was removed meanwhile."
    /** It goes to a new chat, which has no window to wait for. */
    readonly property bool taskToNew: editedTask !== null ? editedTask.target.kind === "new" : taskTarget.startsWith("new:")
    /** Where the notice being edited came from; "" for the person's own message. */
    property string taskNotice: ""
    /** The queue with what was pressed since. */
    readonly property var queue: tasks === null ? [] : Pressed.pressedItems(tasks.tasks, Pressed.pressesOf(session.presses, "tasks"))
    readonly property var doneTasks: queue.filter((task) => task.state !== "waiting")
    readonly property var waitingTasks: queue.filter((task) => task.state === "waiting")
    /** In their order: a place is named by a task that may have moved just before. */
    function pressTask(id, makes, step) {
        taskPressedAt = Date.now()
        calls.press({ kind: "tasks", on: id, makes: makes, steps: [step], read: ["A0.tasks", "list", {}], inOrder: true }, (listed) => {
            if (listed !== null) dashboard.tasks = listed
            dashboard.done()
        }, (words) => dashboard.problem = words)
    }
    function moveTask(id, before) { pressTask(id, { before: before }, ["A0.tasks", "move", { id: id, before: before }]) }
    function sendTask(id) { pressTask(id, { fields: { when: { kind: "free" }, after: null } }, ["A0.tasks", "sendNow", { id: id }]) }
    function removeTask(id) {
        // The task below moves up at the press, under the pointer.
        if (Date.now() - taskPressedAt < Pressed.DOUBLE_MS) return
        pressTask(id, { gone: true }, ["A0.tasks", "remove", { id: id }])
    }
    property real taskPressedAt: 0
    property bool doneOpen: false
    property string taskProblem: ""
    property bool taskSaving: false
    property string todoDraft: ""
    /** The item whose editor is open, as it was then; null for none. */
    property var editingTodo: null
    /** What its editor holds. */
    property var todoDraftOf: null
    property bool todoSaving: false
    property string todoSaveProblem: ""
    function editTodo(item, draft) {
        if (draft === null || editingTodo === null || editingTodo.id !== item.id) {
            editingTodo = draft === null ? null : item
            todoSaving = false
            todoSaveProblem = ""
        }
        todoDraftOf = draft
    }
    /** The to-dos on their way (`{key, title, list, at, problem}`), each from the press on: the field is free for the next. */
    property var todosAdding: []
    function addTodo(title, list) {
        if (title.trim() === "") return
        const todo = { key: Date.now() + "-" + todosAdding.length, title: title.trim(), list: list.trim() === "" ? "To do" : list.trim(), at: Date.now(), problem: null }
        todosAdding = todosAdding.concat([todo])
        sendTodo(todo, false)
    }
    /** `asked`: it was sent before, and the line may have taken only the answer: it is looked for first. */
    function sendTodo(todo, asked) {
        const say = (problem) => todosAdding = todosAdding.map((each) => each.key === todo.key ? Object.assign({}, each, { problem: problem }) : each)
        const added = () => { dropTodo(todo); done() }
        const send = () => calls.call("A0.todos", "add", { title: todo.title, list: todo.list }, added,
            (words) => look(added, () => say("Could not add it: " + words)))
        const look = (there, missing) => calls.call("A0.todos", "list", {}, (answer) => {
            // A minute for two clocks apart.
            const found = answer.items.some((item) => item.title === todo.title && item.list === todo.list
                && item.createdAt >= todo.at - 60000 && item.createdBy.kind === "person")
            if (found) there()
            else missing()
        }, missing)
        say(null)
        if (asked) look(added, send)
        else send()
    }
    function dropTodo(todo) { todosAdding = todosAdding.filter((each) => each.key !== todo.key) }
    function todoGone(id) { return board !== null && !board.items.some((item) => item.id === id) }
    /** Saves what its editor holds; the editor stays as it is until the server has it. */
    function saveTodo(item, typed) {
        const opened = editingTodo
        if (todoSaving || opened === null) return
        const fields = D.changedFields(opened, typed)
        const saved = () => {
            if (editingTodo === opened) editTodo(item, null)
            done()
        }
        if (!todoGone(item.id) && Object.keys(fields).length === 0) return saved()
        todoSaving = true
        todoSaveProblem = ""
        const failed = (words) => {
            if (editingTodo !== opened) return
            todoSaving = false
            todoSaveProblem = "Could not save it: " + words
        }
        if (todoGone(item.id)) calls.call("A0.todos", "add", Object.assign({}, typed, { chat: opened.chat }), saved, failed)
        else calls.call("A0.todos", "update", Object.assign({ id: item.id }, fields), saved, failed)
    }
    readonly property var todoLists: D.todosByList(shownTodos(), board === null ? [] : board.lists)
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
        return D.withEdited(board.items, editingTodo).filter((item) => (editingTodo !== null && item.id === editingTodo.id)
            || (D.showsTodo(todoShow, item.state)
                && (needle === ""
                    || item.title.toLowerCase().indexOf(needle) !== -1
                    || item.notes.toLowerCase().indexOf(needle) !== -1
                    || item.list.toLowerCase().indexOf(needle) !== -1)))
    }
    function undoTodo(change) {
        calls.call("A0.todos", "undo", { change: change.id }, () => dashboard.done(), (words) => dashboard.problem = "Could not take it back: " + words)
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
    /** Workbench's list, as the panel and `DashboardThreads` follow it. */
    readonly property var workThreads: everyThread.list
    property double now: Date.now()
    function showTab(id) {
        activeTab = id
        const parts = {
            overview: overviewSection,
            workbench: workbenchPart,
            chats: chatsPart,
            tasks: tasksPart,
            usage: usagePart,
            statistics: statisticsPart,
            speed: speedPart,
            todo: todoPart
        }
        // A part's place in the page: the wide page holds some in a column of their own, whose `y` is the column's.
        const part = parts[id]
        scroll.contentY = Math.max(0, body.y + (part === undefined ? 0 : part.mapToItem(body, 0, 0).y) - 8)
    }
    /** Opens a thread, at one of its questions when `ask` names it. */
    function openWorkThread(threadId, ask) {
        showTab("workbench")
        if (ask === undefined) everyThread.pick(threadId)
        else everyThread.pickAsk(threadId, ask)
    }
    /** Why the last press failed, until one works. */
    property string problem: ""
    /** What the page's own reads could not read, until a round of them reads all of it. Each round wrote its failure in
     *  `problem`, at the foot of the page, and it stood there for good. */
    property string readProblem: ""
    property int readRound: 0
    property int failedRound: -1
    /** A press worked: what it changed shows. */
    function changedHeld() {
        heldFailure = ""
        done()
    }
    function notHeldSo(words) { heldFailure = D.problemWords(words, D.HELD_LATER, "change that") }
    /** A change to a to-do on its way: `could` begins the words for one that is refused. */
    function editTodoNow(method, args, could) {
        const fields = Object.assign({}, args)
        delete fields.id
        const makes = method === "remove" ? { gone: true } : method === "move" ? { before: args.before } : { fields: fields }
        // In their order: a place is named by an item that may have moved just before.
        calls.press({ kind: "todos", on: args.id, makes: makes, steps: [["A0.todos", method, args]], read: ["A0.todos", "list", {}], inOrder: true }, (list) => {
            if (list !== null) boardRead = list
            done()
        }, (words) => problem = could + words)
    }
    function done() {
        problem = ""
        read()
    }
    property int stamp: 0
    property var usageRules: null
    /** The chats the rules hold (`usageQueue`), why they could not be read, and why the last thing done to one was not. */
    property var heldChats: null
    property string heldProblem: ""
    property string heldFailure: ""
    property var usageActivity: null
    property var usagePace: null
    property string statsRange: "7d"
    signal workbenchWanted()
    /** Why a link in a thread did not open: the window says it. */
    signal said(string text)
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
    readonly property PortCalls calls: PortCalls {}

    // Pauses or continues a chat through its own omp, as the web's Chats section: opened for the call (a view of this
    // connection's, counted by the server, so a tab of it stays open), the request, and let go after. The port has no
    // pause of its own: a call of `A0.chatSession.pause` was refused (live test, round 6).
    function hold(threadId, method) {
        // Pause turns into Continue at the press.
        if (Date.now() - heldAt < Pressed.DOUBLE_MS) return
        heldAt = Date.now()
        dashboard.problem = ""
        calls.press({
            kind: "holds", on: threadId, makes: { state: method === "pause" ? "paused" : "working" },
            steps: [["A0.chatSession", "open", { threadId: threadId }], ["A0.chatSession", "request", { threadId: threadId, method: method, params: {} }]],
            last: ["A0.chatSession", "close", { threadId: threadId }],
            read: ["A0.runningChats", "list", {}]
        }, (listed) => {
            if (listed !== null) dashboard.running = listed.chats
        }, (words) => dashboard.problem = "Could not " + (method === "pause" ? "pause it" : "continue it") + ": " + words)
    }
    property real heldAt: 0
    /** The running chats with the pauses pressed since. */
    readonly property var runningNow: D.heldNow(running, Pressed.pressesOf(session.presses, "holds"))

    /** The questions omp asks that are answered here; the others need their chat. */
    function askedHere(request) { return ["ui.ask", "ui.form", "ui.confirm", "ui.select"].includes(request.method) }
    function read() {
        dashboard.now = Date.now()
        if (failedRound !== readRound) readProblem = ""
        readRound += 1
        const round = readRound
        const failed = (words) => {
            if (round !== dashboard.readRound) return
            dashboard.failedRound = round
            dashboard.readProblem = words
        }
        calls.call("A0.runningChats", "list", {}, (answer) => { dashboard.running = answer.chats; dashboard.runningReady = true; dashboard.stamp++ }, (words) => { dashboard.runningReady = true; failed(words) })
        calls.call("A0.stats", "summary", { range: "24h" }, (answer) => { dashboard.stats = answer; dashboard.stamp++ }, failed)
        calls.call("A0.questions", "list", {}, (answer) => { dashboard.questions = answer; dashboard.stamp++ }, failed)
        calls.call("A0.tasks", "list", {}, (answer) => { dashboard.tasks = answer; dashboard.stamp++ }, failed)
        calls.call("A0.todos", "list", {}, (answer) => { dashboard.boardRead = answer; dashboard.stamp++ }, failed)
        calls.call("A0.todos", "history", {}, (answer) => dashboard.todoChanges = answer.changes, failed)
        calls.call("A0.todos", "mirror", {}, (answer) => {
            dashboard.todoMirror = answer
            // Not over what is being typed.
            if (dashboard.mirrorOpen) return
            if (answer.address !== null) dashboard.mirrorAddress = answer.address
            if (answer.target !== null) dashboard.mirrorTarget = answer.target
        }, failed)
        calls.call("A1.usageLimitStore", "history", {}, (answer) => { dashboard.history = answer; dashboard.stamp++ }, failed)
        calls.call("A0.chatSession", "runningModels", {}, (answer) => { dashboard.runningModels = answer.chats; dashboard.stamp++ }, failed)
        calls.call("A0.stats", "summary", { range: "7d" }, (answer) => {
            dashboard.weekStats = answer
            if (dashboard.statsRange === "7d") dashboard.statsDetail = answer
            dashboard.stamp++
        }, failed)
        calls.call("A0.chatSession", "usageShares", {}, (answer) => { dashboard.shares = answer; dashboard.stamp++ }, failed)
        calls.call("A1.usageLimitStore", "read", {}, (answer) => { dashboard.limits = answer; dashboard.stamp++ }, failed)
        calls.call("A1.usageLimitStore", "pace", {}, (answer) => { dashboard.usagePace = answer; dashboard.stamp++ }, failed)
        calls.call("A0.chatSession", "usageRules", {}, (answer) => { dashboard.usageRules = answer; dashboard.stamp++ }, failed)
        calls.call("A0.chatSession", "usageRuleScopes", {}, (answer) => { dashboard.usageScopes = answer; dashboard.stamp++ }, failed)
        calls.call("A0.chatSession", "usageQueue", {}, (answer) => {
            dashboard.heldChats = answer
            dashboard.heldProblem = ""
            dashboard.stamp++
        }, (words) => dashboard.heldProblem = D.problemWords(words, D.HELD_LATER, "read the held chats"))
        calls.call("A0.chatSession", "usageActivity", {}, (answer) => { dashboard.usageActivity = answer; dashboard.stamp++ }, failed)
    }
    function readStatsDetail() {
        const range = statsRange
        // The overview's own week, read with the rest (`read`): not asked for twice.
        if (range === "7d") {
            if (weekStats !== null) statsDetail = weekStats
            return
        }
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
        if (taskDraft.trim() === "") {
            taskProblem = "Write the message first."
            return
        }
        const text = editedTask !== null && taskNotice !== "" ? D.asNotice(taskNotice, taskDraft) : taskDraft.trim()
        const choice = D.taskChoices(running).find((each) => each.value === taskTarget)
        if (editedTask === null && choice === undefined) {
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
            when = { kind: taskWhen === "reset" && taskToNew ? "free" : taskWhen }
        }
        taskSaving = true
        taskProblem = ""
        const done = () => {
            taskDraft = ""
            editedTask = null
            taskForm = false
            taskSaving = false
            read()
        }
        const failed = (words) => {
            taskSaving = false
            taskProblem = words
        }
        if (editedTask !== null && taskLeft === "") {
            calls.call("A0.tasks", "update", { id: editedTask.id, text: text, when: when }, done, failed)
        } else if (editedTask !== null) {
            const again = { text: text, target: editedTask.target, when: when }
            if ((editedTask.label ?? null) !== null) again.label = editedTask.label
            calls.call("A0.tasks", "add", again, done, failed)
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
    /** Opened anew, it stands at its start; come back to, where it was left. */
    property bool fresh: true
    /** It may be made ahead of its first showing (`main.qml`): nothing is asked of the server until it shows. */
    function show() {
        if (!visible) return
        if (fresh) scroll.contentY = 0
        fresh = false
        read()
        if (statsDetail === null) readStatsDetail()
    }
    Component.onCompleted: show()
    onVisibleChanged: show()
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
        // The next round of reads says what one of these could not read.
        function onWaitingChanged() {
            if (!dashboard.visible) return
            dashboard.calls.call("A0.questions", "list", {}, (answer) => { dashboard.questions = answer; dashboard.stamp++ }, null)
            dashboard.calls.call("A0.todos", "list", {}, (answer) => { dashboard.boardRead = answer; dashboard.stamp++ }, null)
            dashboard.calls.call("A0.tasks", "list", {}, (answer) => { dashboard.tasks = answer; dashboard.stamp++ }, null)
        }
        // Back after a time away: what could not be read is read now, not at the next half minute.
        function onStateChanged() { if (dashboard.visible && dashboard.appSession.state === "connected" && dashboard.readProblem !== "") dashboard.read() }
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
        // The title and the tabs beside it, or under it where they have no room (the web's `flex-wrap`), on as many lines
        // as they need: a strip that scrolled sideways hid To do past the right edge at 800 px, with no way to reach it by
        // pointer (round 12).
        Item {
            id: head
            readonly property real pillRoom: asks.visible ? asks.width + 16 : 0
            readonly property bool beside: width >= 16 + title.width + 12 + tabs.natural + pillRoom
            Layout.fillWidth: true
            implicitHeight: beside ? 44 : 32 + tabs.height + 4
            Label {
                id: title
                x: 16
                y: head.beside ? 10 : 4
                text: "Dashboard"
                color: Theme.t1
                font.pixelSize: Theme.px(16)
                font.weight: Font.Medium
                rightPadding: 8
            }
            AsksPill {
                id: asks
                readonly property var threads: everyThread.bench
                readonly property var waits: T.questionsIn(null, threads.all, threads.shares, threads.types)
                anchors.right: parent.right
                anchors.rightMargin: 12
                y: head.beside ? 9 : 3
                count: dashboard.stops + (threads.counted ? waits.decide + waits.tell : 0)
                onClicked: dashboard.questionsWanted()
            }
            Flow {
                id: tabs
                readonly property real natural: {
                    let sum = 0
                    for (const each of children) if (each.modelData !== undefined) sum += each.width + spacing
                    return Math.ceil(Math.max(0, sum - spacing))
                }
                x: head.beside ? title.x + title.width + 12 : 8
                y: head.beside ? 8 : 32
                width: Math.min(natural, head.width - x - 8)
                // The web's 4 px, less what Qt adds in rounding each button's words up.
                spacing: 3.4
                Repeater {
                    model: [
                        { id: "overview", label: "Overview" },
                        { id: "workbench", label: "Workbench" },
                        { id: "chats", label: "Chats" },
                        { id: "tasks", label: "Tasks" },
                        { id: "usage", label: "Usage" },
                        { id: "statistics", label: "Statistics" },
                        { id: "speed", label: "Speed" },
                        { id: "todo", label: "To do" }
                    ]
                    delegate: AppButton {
                        required property var modelData
                        size: "sm"
                        variant: "ghost"
                        words: Theme.t2
                        text: modelData.label
                        onClicked: dashboard.showTab(modelData.id)
                    }
                }
            }
        }
        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
        // Over the page, in sight wherever it is scrolled: at its foot a refused press seemed to do nothing.
        Label {
            objectName: "dashboard-problem"
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            visible: text !== ""
            text: dashboard.problem !== "" ? dashboard.problem
                : dashboard.readProblem !== "" ? "Not all of it could be read: " + dashboard.readProblem : ""
            textFormat: Text.PlainText
            color: Theme.bad
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }
        Flickable {
            id: scroll
            SmoothScroll {}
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
                    // By the page's own width, as the web's container queries (`@2xl`, `@5xl`).
                    columns: scroll.width >= 1024 ? 5 : scroll.width >= 672 ? 3 : 2
                    DashboardTile { title: "Spent in 24 hours"; value: dashboard.stats === null ? "…" : D.dollars(dashboard.stats.totals.cost); note: dashboard.stats === null ? "Reading omp's statistics" : D.requestWords(dashboard.stats.totals.requests); valueInk: Theme.accentInk }
                    DashboardTile { title: "Spent in 7 days"; value: dashboard.weekStats === null ? "…" : D.dollars(dashboard.weekStats.totals.cost); note: dashboard.weekStats === null ? "" : D.requestWords(dashboard.weekStats.totals.requests) }
                    DashboardTile { title: "Tokens in 24 hours"; value: dashboard.stats === null ? "…" : D.compact(dashboard.stats.totals.inputTokens + dashboard.stats.totals.cacheReadTokens + dashboard.stats.totals.outputTokens); note: dashboard.stats === null ? "" : D.percent(dashboard.stats.totals.cacheRate) + " from the cache" }
                    DashboardTile { title: "Failed in 24 hours"; value: dashboard.stats === null ? "…" : D.percent(dashboard.stats.totals.errorRate); note: dashboard.stats === null ? "" : dashboard.stats.totals.failed + " of " + D.requestWords(dashboard.stats.totals.requests) }
                    Rectangle {
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        radius: Theme.radius(8)
                        color: Theme.panel
                        border.color: Theme.l2
                        implicitHeight: runningCard.implicitHeight + 20
                        ColumnLayout {
                            id: runningCard
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.top: parent.top
                            anchors.leftMargin: 12
                            anchors.rightMargin: 12
                            anchors.topMargin: 10
                            spacing: 4
                            Label { text: "Chats running"; color: Theme.t3; font.pixelSize: Theme.small }
                            Label { text: String(dashboard.running.length); color: Theme.t1; font.pixelSize: Math.round(20 * Theme.rem); font.weight: Font.Medium }
                            // Its words wrap 2 px apart (`gap-y-0.5`), 12 px beside each other: a Flow has one gap for both.
                            Flow {
                                Layout.fillWidth: true
                                spacing: 2
                                Repeater {
                                    model: [
                                        { state: "working", label: "working", color: Theme.live },
                                        { state: "waiting", label: "wait for you", color: Theme.warnBase },
                                        { state: "paused", label: "paused", color: Theme.warnBase },
                                        { state: "idle", label: "idle", color: Theme.t4 }
                                    ]
                                    delegate: RowLayout {
                                        required property var modelData
                                        spacing: 6
                                        Rectangle { Layout.preferredWidth: 6; Layout.preferredHeight: 6; radius: 3; color: modelData.color }
                                        Label { rightPadding: 10; text: dashboard.running.filter((chat) => chat.state === modelData.state).length + " " + modelData.label; color: Theme.t2; font.pixelSize: Theme.small }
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
                            Layout.topMargin: 5
                            Layout.bottomMargin: 16
                            markdown: dashboard.workThreads === null || dashboard.workThreads.briefing === null ? "" : dashboard.workThreads.briefing.text
                            knownIds: everyThread.knownIds
                            fontSize: Theme.body
                            onOpenThread: (threadId) => dashboard.openWorkThread(threadId)
                        }
                        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                        SectionTitle { title: "Workbench"; hint: "Every chat's threads, one per plan, feature, bug or question: pick one to read it, answer its questions and write in it." }
                        DashboardThreads {
                            id: everyThread
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.bottomMargin: 16
                            Layout.preferredHeight: implicitHeight
                            session: dashboard.appSession
                            folder: dashboard.folder
                            wide: scroll.width >= 896
                            onScreen: {
                                const top = body.height > 0 ? mapToItem(body, 0, 0).y + body.y - scroll.contentY : 0
                                return dashboard.visible && top < scroll.height && top + height > 0
                            }
                            onSaid: (text) => dashboard.said(text)
                        }
                        Rectangle { Layout.fillWidth: true; Layout.preferredHeight: 1; color: Theme.l2 }
                        SectionTitle { title: "Questions"; hint: "Chats omp stopped to ask you something. Answered here, the chat goes on." }
                        Label { visible: dashboard.questions === null; Layout.leftMargin: 16; text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; WaitProbe { name: "dashboard: questions"; screen: "dashboard"; waiting: dashboard.questions === null } }
                        ColumnLayout {
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.bottomMargin: 16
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
                            // Kept by chat and by question: each read of the list made every card anew, and answers half filled in
                            // were gone every 30 seconds.
                            KeyedRepeater {
                                items: dashboard.questions === null ? [] : dashboard.questions.chats.filter((chat) => chat.requests.some(dashboard.askedHere))
                                keyOf: (chat) => chat.threadId
                                delegate: ColumnLayout {
                                    id: questionRow
                                    required property string json
                                    readonly property var modelData: JSON.parse(json)
                                    Layout.fillWidth: true
                                    Label { text: questionRow.modelData.title || "A new chat"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium }
                                    KeyedRepeater {
                                        items: questionRow.modelData.requests.filter(dashboard.askedHere)
                                        delegate: AskCard {
                                            required property string json
                                            readonly property var modelData: JSON.parse(json)
                                            Layout.fillWidth: true
                                            request: modelData
                                            waiting: Math.max(0, D.openQuestionsIn({ chats: [questionRow.modelData] }) - 1)
                                            onAnswered: (answer) => dashboard.calls.call(
                                                "A0.chatSession",
                                                "answer",
                                                { threadId: questionRow.modelData.threadId, id: modelData.id, answer: answer },
                                                () => dashboard.done(),
                                                (words) => dashboard.problem = words,
                                            )
                                        }
                                    }
                                    SettingRow.Plain { text: "Open chat"; onClicked: dashboard.Window.window.openChat(questionRow.modelData.threadId, "") }
                                }
                            }
                        }
                        Loader {
                            Layout.fillWidth: true
                            active: everyThread.bench.types !== null
                            visible: active
                            sourceComponent: ColumnLayout {
                                spacing: 0
                                Rectangle { Layout.fillWidth: true; Layout.preferredHeight: 1; color: Theme.l2 }
                                SectionTitle { title: "Questions in threads"; hint: "What the chats ask you in Workbench, by what it needs of you. A click opens it." }
                                DashboardWaiting {
                                    Layout.fillWidth: true
                                    Layout.leftMargin: 16
                                    Layout.rightMargin: 16
                                    Layout.bottomMargin: 16
                                    bench: everyThread.bench
                                    calls: dashboard.calls
                                    live: dashboard.visible
                                    wide: scroll.width >= 768
                                    onOpened: (thread, ask) => dashboard.openWorkThread(thread, ask)
                                }
                            }
                        }
                    }
                }
                // From 1024 px the parts go side by side as the web's page: chats, tasks and the to-do list on the left,
                // usage and statistics on the right (its `@5xl` grid, 1.15fr and 1fr); narrower, one under the other.
                GridLayout {
                    id: sides
                    Layout.fillWidth: true
                    columns: scroll.width >= 1024 ? 2 : 1
                    columnSpacing: 16
                    rowSpacing: 16
                ColumnLayout {
                    Layout.fillWidth: true
                    // 1.15 parts of 2.15: a grid does not go by stretch factors.
                    Layout.preferredWidth: sides.columns === 2 ? (sides.width - 16) * 115 / 215 : 0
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
                    Layout.bottomMargin: 16
                    spacing: 0
                    Label { visible: !dashboard.runningReady; text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; WaitProbe { name: "dashboard: running chats"; screen: "dashboard"; waiting: !dashboard.runningReady } }
                    Label { visible: dashboard.runningReady && dashboard.running.length === 0; text: "No chat is running now."; color: Theme.t3; font.pixelSize: Theme.body }
                    KeyedRepeater {
                        items: dashboard.runningNow
                        keyOf: (item) => item.threadId
                        delegate: ColumnLayout {
                            required property string json
                            readonly property var modelData: JSON.parse(json)
                            required property int index
                            Layout.fillWidth: true
                            spacing: 0
                            RowLayout {
                                Layout.fillWidth: true
                                Layout.topMargin: 8
                                Layout.bottomMargin: 8
                                spacing: 12
                                Accessible.role: Accessible.ListItem
                                Accessible.name: (modelData.title || "New chat") + ", " + modelData.words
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
                                            color: modelData.state === "working" ? Theme.live : modelData.state === "idle" ? Theme.t4 : Theme.warnBase
                                        }
                                        Label { Layout.fillWidth: true; text: modelData.title || "New chat"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium; elide: Text.ElideRight }
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        leftPadding: 16
                                        text: modelData.words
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
                                        onClicked: dashboard.Window.window.openChat(modelData.threadId, modelData.sessionFile || "")
                                    }
                                }
                            }
                            Rectangle { visible: index < dashboard.running.length - 1; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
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
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16; Layout.bottomMargin: 16; spacing: 4
                    Label {
                        Layout.fillWidth: true
                        visible: dashboard.tasks !== null && dashboard.waitingTasks.length === 0 && !dashboard.taskForm
                        text: "No task waits. A task is a message for a chat, sent as soon as the chat is free, after its window resets, or at a time."
                        color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                    }
                    NewTask { visible: !dashboard.taskForm && dashboard.waitingTasks.length === 0 }
                    Rectangle {
                        visible: dashboard.taskForm
                        Layout.fillWidth: true
                        radius: Theme.radius(8)
                        color: "transparent"
                        border.color: Theme.l2
                        implicitHeight: taskFormContent.implicitHeight + 26
                        ColumnLayout {
                            id: taskFormContent
                            anchors.fill: parent
                            anchors.margins: 13
                            spacing: 12
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 4
                                Label {
                                    readonly property var heading: dashboard.editedTask === null ? null : D.taskWords(dashboard.editedTask).heading
                                    text: heading === null ? "Message" : "Message · " + heading
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                    TapHandler { onTapped: taskMessage.forceActiveFocus() }
                                }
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
                                    font.pixelSize: Theme.body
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
                                visible: dashboard.editedTask === null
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
                                    font.pixelSize: Theme.body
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
                                        leftPadding: 24
                                        text: "As soon as the chat is free"
                                        font.pixelSize: Theme.body
                                        checked: dashboard.taskWhen === "free" || (dashboard.taskToNew && dashboard.taskWhen === "reset")
                                        onClicked: dashboard.taskWhen = "free"
                                        contentItem: Label {
                                            text: taskFree.text
                                            color: Theme.t1
                                            font.pixelSize: Theme.body
                                            verticalAlignment: Text.AlignVCenter
                                        }
                                        indicator: RadioMark { y: (parent.height - height) / 2; chosen: taskFree.checked; keyed: taskFree.visualFocus }
                                    }
                                    RadioButton {
                                        id: taskReset
                                        visible: !dashboard.taskToNew
                                        Layout.fillWidth: true
                                        Layout.preferredHeight: 44
                                        leftPadding: 24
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
                                        indicator: RadioMark { y: (parent.height - height) / 2; chosen: taskReset.checked; keyed: taskReset.visualFocus }
                                    }
                                    RadioButton {
                                        id: taskAtTime
                                        Layout.fillWidth: true
                                        Layout.preferredHeight: 44
                                        leftPadding: 24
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
                                        indicator: RadioMark { y: (parent.height - height) / 2; chosen: taskAtTime.checked; keyed: taskAtTime.visualFocus }
                                    }
                                }
                                WhenPicker {
                                    visible: dashboard.taskWhen === "at"
                                    Layout.fillWidth: true
                                    Layout.maximumWidth: 288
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
                                visible: dashboard.taskLeft !== ""
                                Layout.fillWidth: true
                                text: dashboard.taskLeft
                                color: Theme.warn
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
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
                                spacing: 8
                                AppButton {
                                    text: dashboard.taskLeft !== "" ? "Queue it as a new task" : dashboard.editedTask === null ? "Queue it" : "Save task"
                                    enabled: !dashboard.taskSaving
                                    onClicked: dashboard.saveTask()
                                }
                                AppButton {
                                    variant: "ghost"
                                    text: "Cancel"
                                    onClicked: {
                                        dashboard.taskDraft = ""
                                        dashboard.editedTask = null
                                        dashboard.taskProblem = ""
                                        dashboard.taskForm = false
                                    }
                                }
                            }
                        }
                    }
                    KeyedRepeater {
                        items: dashboard.waitingTasks
                        delegate: Rectangle {
                            id: taskCard
                            required property string json
                            readonly property var modelData: JSON.parse(json)
                            readonly property var words: D.taskWords(modelData)
                            readonly property int at: dashboard.waitingTasks.findIndex((task) => task.id === modelData.id)
                            visible: dashboard.editedTask === null || dashboard.editedTask.id !== modelData.id
                            Layout.fillWidth: true
                            Layout.topMargin: at > 0 || dashboard.taskForm ? 4 : 0
                            implicitHeight: taskColumn.implicitHeight + 18
                            radius: Theme.radius(8)
                            color: "transparent"
                            border.color: Theme.l2
                            Accessible.role: Accessible.ListItem
                            Accessible.name: words.text
                            ColumnLayout {
                                id: taskColumn
                                x: 13
                                y: 9
                                width: parent.width - 26
                                spacing: 4
                                Label { visible: taskCard.words.heading !== null; text: taskCard.words.heading ?? ""; color: Theme.t2; font.pixelSize: Theme.small; font.weight: Font.Medium }
                                Label { Layout.fillWidth: true; text: taskCard.words.text; textFormat: Text.PlainText; color: Theme.t1; font.pixelSize: Theme.body; wrapMode: Text.Wrap; maximumLineCount: 2; elide: Text.ElideRight }
                                Label {
                                    Layout.fillWidth: true
                                    text: D.targetWords(taskCard.modelData, dashboard.running) + " · " + D.whenWords(taskCard.modelData)
                                    color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                                }
                                RowLayout {
                                    spacing: 4
                                    TaskButton { shape: "arrow-up"; tip: "Move up"; enabled: taskCard.at > 0; onClicked: dashboard.moveTask(taskCard.modelData.id, dashboard.waitingTasks[taskCard.at - 1].id) }
                                    TaskButton { shape: "arrow-down"; tip: "Move down"; enabled: taskCard.at < dashboard.waitingTasks.length - 1; onClicked: dashboard.moveTask(taskCard.modelData.id, dashboard.waitingTasks[taskCard.at + 2]?.id ?? null) }
                                    AppButton {
                                        size: "sm"
                                        variant: "ghost"
                                        shape: "send"
                                        text: "Send now"
                                        enabled: taskCard.modelData.when.kind !== "free"
                                        onClicked: dashboard.sendTask(taskCard.modelData.id)
                                    }
                                    TaskButton {
                                        shape: "pencil"
                                        tip: "Edit task"
                                        onClicked: {
                                            const task = taskCard.modelData
                                            dashboard.taskProblem = ""
                                            dashboard.editedTask = task
                                            // A notice is edited as its words, and is a notice again as it is saved.
                                            dashboard.taskNotice = taskCard.words.source ?? ""
                                            dashboard.taskDraft = taskCard.words.text
                                            dashboard.taskWhen = task.when.kind
                                            dashboard.taskAt = D.localInput(task.when.kind === "at" ? task.when.at : task.after || D.inAnHour(Date.now()))
                                            dashboard.taskForm = true
                                        }
                                    }
                                    TaskButton { shape: "trash"; tip: "Remove task"; onClicked: dashboard.removeTask(taskCard.modelData.id) }
                                }
                            }
                        }
                    }
                    NewTask { visible: !dashboard.taskForm && dashboard.waitingTasks.length > 0 }
                    // Those that went or could not, folded away as the web's.
                    ToolButton {
                        id: doneFold
                        readonly property int count: dashboard.doneTasks.length
                        visible: count > 0
                        implicitHeight: 44
                        padding: 0
                        text: "Sent and failed (" + count + ")"
                        Accessible.checked: dashboard.doneOpen
                        onClicked: dashboard.doneOpen = !dashboard.doneOpen
                        contentItem: Row {
                            spacing: 6
                            Icon { anchors.verticalCenter: parent.verticalCenter; shape: dashboard.doneOpen ? "chevron-down" : "chevron-right"; size: 12; color: Theme.t3 }
                            Label { anchors.verticalCenter: parent.verticalCenter; text: doneFold.text; color: Theme.t3; font.pixelSize: Theme.small }
                        }
                        background: Item {}
                    }
                    KeyedRepeater {
                        items: dashboard.doneOpen ? dashboard.doneTasks : []
                        delegate: ColumnLayout {
                            id: doneRow
                            required property string json
                            readonly property var modelData: JSON.parse(json)
                            readonly property var words: D.taskWords(modelData)
                            Layout.fillWidth: true
                            spacing: 6
                            RowLayout {
                                Layout.fillWidth: true
                                spacing: 8
                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 0
                                    Label { Layout.fillWidth: true; text: (doneRow.words.heading === null ? "" : doneRow.words.heading + ": ") + doneRow.words.text.replace(/\s+/g, " "); textFormat: Text.PlainText; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight; maximumLineCount: 1 }
                                    Label { Layout.fillWidth: true; text: D.taskStatusWords(doneRow.modelData, dashboard.running); color: doneRow.modelData.state === "failed" ? Theme.bad : Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                                }
                                AppButton {
                                    size: "xs"
                                    variant: "ghost"
                                    visible: doneRow.modelData.state === "sent" && doneRow.modelData.sentTo !== null
                                    text: "Open chat"
                                    onClicked: dashboard.Window.window.openChat(doneRow.modelData.sentTo, "")
                                }
                                TaskButton { shape: "trash"; tip: "Remove task"; onClicked: dashboard.removeTask(doneRow.modelData.id) }
                            }
                            Rectangle { Layout.fillWidth: true; visible: doneRow.modelData.id !== dashboard.doneTasks[dashboard.doneTasks.length - 1]?.id; implicitHeight: 1; color: Theme.l2 }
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
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16; spacing: 0
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8
                        AppField {
                            id: newTodo
                            enters: addTodo
                            Layout.fillWidth: true
                            placeholderText: "Add a to-do"
                            Accessible.name: "New to-do"
                            text: dashboard.todoDraft
                            onTextChanged: dashboard.todoDraft = text
                        }
                        AppField {
                            enters: addTodo
                            // The web's two boxes share the row 3 to 1, their 22 px of border and padding aside.
                            Layout.preferredWidth: Math.max(112, (parent.width - addTodo.width - 60) / 4 + 22)
                            placeholderText: "To the list"
                            Accessible.name: "To the list"
                            text: dashboard.todoList
                            onTextChanged: dashboard.todoList = text
                        }
                        AppButton {
                            id: addTodo
                            variant: "default"
                            text: "Add"
                            enabled: dashboard.todoDraft.trim() !== ""
                            onClicked: {
                                dashboard.addTodo(dashboard.todoDraft, dashboard.todoList)
                                dashboard.todoDraft = ""
                            }
                        }
                    }
                    SteadyRepeater {
                        places: dashboard.todosAdding.length
                        delegate: RowLayout {
                            id: adding
                            required property int index
                            readonly property var todo: dashboard.todosAdding[index] ?? null
                            Layout.fillWidth: true
                            Layout.topMargin: 8
                            spacing: 8
                            Label {
                                Layout.fillWidth: true
                                text: adding.todo === null ? "" : adding.todo.title + ": " + (adding.todo.problem ?? "adding…")
                                color: adding.todo !== null && adding.todo.problem !== null ? Theme.bad : Theme.t3
                                font.pixelSize: Theme.body
                                wrapMode: Text.Wrap
                            }
                            AppButton {
                                visible: adding.todo !== null && adding.todo.problem !== null
                                size: "sm"
                                variant: "outline"
                                text: "Add again"
                                onClicked: dashboard.sendTodo(adding.todo, true)
                            }
                            AppButton {
                                visible: adding.todo !== null && adding.todo.problem !== null
                                size: "sm"
                                variant: "ghost"
                                text: "Drop"
                                onClicked: dashboard.dropTodo(adding.todo)
                            }
                        }
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        Layout.topMargin: 12
                        spacing: 8
                        // To do, Done or All, in one frame (the web's `ToggleGroup`).
                        AppChoices {
                            choices: [{ id: "open", label: "To do" }, { id: "done", label: "Done" }, { id: "all", label: "All" }]
                            current: dashboard.todoShow
                            onPicked: (id) => dashboard.todoShow = id
                        }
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
                        visible: dashboard.board !== null && dashboard.shownTodos().length === 0
                        Layout.fillWidth: true
                        Layout.topMargin: 12
                        text: dashboard.todoSearch.trim() !== "" ? "Nothing in the list matches “" + dashboard.todoSearch.trim() + "”."
                            : dashboard.todoShow === "done" ? "Nothing done yet."
                            : "Nothing to do. Add what's next above; your chats can add to it too."
                        textFormat: Text.PlainText
                        color: Theme.t3
                        font.pixelSize: Theme.body
                        wrapMode: Text.Wrap
                    }
                    // List by list, each under its name; the rows stay as the board changes (`SteadyRepeater`).
                    SteadyRepeater {
                        places: dashboard.todoLists.length
                        delegate: ColumnLayout {
                            id: oneList
                            required property int index
                            readonly property var held: dashboard.todoLists[index] ?? ({ name: "", items: [] })
                            Layout.fillWidth: true
                            Layout.topMargin: 12
                            spacing: 0
                            Accessible.role: Accessible.List
                            Accessible.name: held.name
                            Label { text: oneList.held.name; textFormat: Text.PlainText; color: Theme.t3; font.pixelSize: Theme.small; font.weight: Font.Medium }
                            SteadyRepeater {
                                places: oneList.held.items.length
                                delegate: TodoItem {
                                    required property int index
                                    Layout.fillWidth: true
                                    item: oneList.held.items[index] ?? null
                                    first: index === 0
                                    last: index === oneList.held.items.length - 1
                                    draft: item !== null && dashboard.editingTodo !== null && dashboard.editingTodo.id === item.id ? dashboard.todoDraftOf : null
                                    gone: item !== null && dashboard.todoGone(item.id)
                                    saving: draft !== null && dashboard.todoSaving
                                    problem: draft !== null ? dashboard.todoSaveProblem : ""
                                    onSaved: (fields) => dashboard.saveTodo(item, fields)
                                    onChange: (fields) => dashboard.editTodoNow("update", Object.assign({ id: item.id }, fields), "Could not change it: ")
                                    onMove: (step) => {
                                        const before = D.todoBefore(oneList.held.items, item, step)
                                        if (before !== undefined) dashboard.editTodoNow("move", { id: item.id, before: before }, "Could not move it: ")
                                    }
                                    onRemove: dashboard.editTodoNow("remove", { id: item.id }, "Could not remove it: ")
                                    onEdit: (draft) => dashboard.editTodo(item, draft)
                                    onOpenChat: (threadId) => dashboard.Window.window.openChat(threadId, "")
                                }
                            }
                        }
                    }
                }
                ColumnLayout {
                    visible: dashboard.todoChanges.length > 0
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.topMargin: 12
                    spacing: 0
                    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
                    // The newest change with its Undo, then Copy as Markdown and All changes, as the web's list
                    // (round 14: Qt's list had none of them).
                    RowLayout {
                        Layout.fillWidth: true
                        Layout.topMargin: 8
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            // As wide as its words, so Undo stands right after them.
                            Layout.maximumWidth: Math.ceil(implicitWidth) + 1
                            text: dashboard.todoChanges.length === 0 ? ""
                                : D.todoChangeLine(dashboard.todoChanges[0]) + " at " + Qt.formatTime(new Date(dashboard.todoChanges[0].at), "hh:mm AP")
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            wrapMode: Text.Wrap
                        }
                        AppButton { Layout.leftMargin: -2; size: "xs"; variant: "ghost"; words: Theme.t3; text: "Undo"; onClicked: dashboard.undoTodo(dashboard.todoChanges[0]) }
                        Item { Layout.fillWidth: true }
                        AppButton { size: "xs"; variant: "ghost"; words: Theme.t3; text: dashboard.todoCopied ? "Copied" : "Copy as Markdown"; onClicked: dashboard.copyTodos() }
                        AppButton {
                            size: "xs"
                            variant: "ghost"
                            words: Theme.t3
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
                Rectangle { visible: dashboard.todoMirror !== null; Layout.fillWidth: true; Layout.topMargin: 12; Layout.leftMargin: 16; Layout.rightMargin: 16; implicitHeight: 1; color: Theme.l2 }
                RowLayout {
                    visible: dashboard.todoMirror !== null
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.topMargin: 8
                    Layout.bottomMargin: dashboard.mirrorOpen ? 8 : 16
                    spacing: 8
                    Label { Layout.fillWidth: true; textFormat: Text.StyledText; text: "<font color=\"" + Theme.t2 + "\">Copy in SiYuan:</font> " + Md.escapeHtml(dashboard.todoMirrorWords()); color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                    AppButton {
                        size: "xs"
                        variant: "ghost"
                        words: Theme.t3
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
                        AppField { Accessible.name: "SiYuan's address"; enters: saveMirror; Layout.fillWidth: true; text: dashboard.mirrorAddress; onTextChanged: dashboard.mirrorAddress = text }
                        Label { text: "API token"; color: Theme.t3; font.pixelSize: Theme.small }
                        AppField {
                            Accessible.name: "API token"
                            enters: saveMirror
                            Layout.fillWidth: true
                            echoMode: TextInput.Password
                            autoScroll: false
                            placeholderText: dashboard.todoMirror !== null && dashboard.todoMirror.tokenSaved ? "Saved; type a new one to change it" : ""
                            text: dashboard.mirrorToken
                            onTextChanged: dashboard.mirrorToken = text
                        }
                        Label { Layout.fillWidth: true; text: "The page's id (its block id, as Copy ID gives it)"; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                        AppField { enters: saveMirror; Layout.fillWidth: true; placeholderText: "20240101120000-abcdefg"; text: dashboard.mirrorTarget; onTextChanged: dashboard.mirrorTarget = text }
                        RowLayout {
                            AppButton {
                                id: saveMirror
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
                    Layout.preferredWidth: sides.columns === 2 ? (sides.width - 16) * 100 / 215 : 0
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
                    Layout.topMargin: 12
                    text: dashboard.limits === null || dashboard.limits.state !== "ready" ? "" : "Updated " + Qt.formatDateTime(new Date(dashboard.limits.fetchedAt), "hh:mm AP")
                    color: Theme.t3
                    font.pixelSize: Theme.small
                }
                SectionEnd {}
                SectionTitle { title: "Over the day"; hint: "Each window's use over the last day, from the server's readings." }
                Label {
                    visible: dashboard.history === null
                    Layout.fillWidth: true; Layout.leftMargin: 16
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body
                    WaitProbe { name: "dashboard: windows over the day"; screen: "dashboard"; waiting: dashboard.history === null }
                }
                Label {
                    visible: dashboard.history !== null && D.chartWindows(dashboard.history).length === 0
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                    text: "Not enough readings yet: the server reads your accounts every 5 minutes, every minute near a limit."
                    color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                }
                UsageOverDay {
                    visible: windows.length > 0
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    windows: D.chartWindows(dashboard.history)
                }
                SectionEnd {}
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
                        required property int index
                        Layout.fillWidth: true
                        Layout.leftMargin: 16
                        Layout.rightMargin: 16
                        Layout.bottomMargin: index < dashboard.shares.providers.length - 1 ? 10 : 0
                        Label {
                            textFormat: Text.StyledText
                            text: Md.escapeHtml(providerRow.modelData.providerId) + " · <font color=\"" + Theme.t2 + "\">" + Math.round(providerRow.modelData.used) + "% used</font>"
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
                                ctx.reset()
                                const used = Math.max(100, providerRow.modelData.used)
                                let x = 0
                                ctx.beginPath()
                                ctx.roundedRect(0, 0, width, height, height / 2, height / 2)
                                ctx.clip()
                                ctx.fillStyle = Theme.l2
                                ctx.fillRect(0, 0, width, height)
                                const chats = providerRow.modelData.chats.filter((chat) => chat.share > 0 || chat.cost > 0).slice(0, 8)
                                for (let i = 0; i < chats.length; i++) {
                                    const part = chats[i].share / used * width
                                    ctx.fillStyle = Theme.series(i)
                                    ctx.fillRect(x, 0, part, height)
                                    x += part
                                }
                                ctx.fillStyle = Theme.t4
                                ctx.fillRect(x, 0, providerRow.modelData.outside / used * width, height)
                            }
                            Connections { target: dashboard; function onStampChanged() { shareChart.requestPaint() } }
                        }
                        Repeater {
                            model: providerRow.modelData.chats.filter((chat) => chat.share > 0 || chat.cost > 0).slice(0, 8)
                            delegate: RowLayout {
                                required property var modelData
                                required property int index
                                Layout.fillWidth: true
                                spacing: 8
                                Rectangle { Layout.preferredWidth: 8; Layout.preferredHeight: 8; radius: Theme.radius(2); color: Theme.series(parent.index) }
                                Label {
                                    Layout.fillWidth: true
                                    text: dashboard.running.find((chat) => chat.threadId === modelData.threadId)?.title
                                          ?? "A chat (" + modelData.threadId.slice(0, 8) + ")"
                                    color: Theme.t1; font.pixelSize: Theme.small; elide: Text.ElideRight
                                }
                                Label { text: D.partWords(modelData.share); color: Theme.t2; font.pixelSize: Theme.small }
                                Label { Layout.preferredWidth: Theme.px(64); horizontalAlignment: Text.AlignRight; text: D.spendWords(modelData.cost); color: Theme.t3; font.pixelSize: Theme.small }
                            }
                        }
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 8
                            Rectangle { Layout.preferredWidth: 8; Layout.preferredHeight: 8; radius: Theme.radius(2); color: Theme.t4 }
                            Label {
                                Layout.fillWidth: true
                                text: "Outside the app, or before " + Qt.formatTime(new Date(providerRow.modelData.since), "hh:mm AP")
                                color: Theme.t3; font.pixelSize: Theme.small; elide: Text.ElideRight
                            }
                            Label { text: D.partWords(providerRow.modelData.outside); color: Theme.t3; font.pixelSize: Theme.small }
                            Item { Layout.preferredWidth: Theme.px(64); Layout.preferredHeight: 1 }
                        }
                    }
                }
                SectionEnd {}
                SectionTitle { title: "Pace"; hint: "From the server's readings of the last hour." }
                Label {
                    visible: dashboard.usagePace === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                    WaitProbe { name: "dashboard: pace"; screen: "dashboard"; waiting: dashboard.usagePace === null }
                }
                Label {
                    visible: dashboard.usagePace !== null && dashboard.usagePace.windows.length === 0
                    Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                    text: "No readings yet: the server keeps them from its next usage read."
                    color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                }
                Repeater {
                    model: dashboard.usagePace === null ? [] : dashboard.usagePace.windows
                    // The window in t1, what is said of it in t3.
                    delegate: Label {
                        required property var modelData
                        required property int index
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        Layout.topMargin: index === 0 ? 0 : 6
                        textFormat: Text.StyledText
                        text: "<font color=\"" + Theme.t1 + "\">" + Md.escapeHtml(modelData.providerId + ", " + modelData.label) + "</font> · " + Md.escapeHtml(D.usagePaceWords(modelData))
                        color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap
                    }
                }
                SectionEnd {}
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
                            id: ruleSwitch
                            on: modelData.rule.enabled
                            Accessible.name: modelData.rule.name + " on"
                            onToggled: {
                                const rule = JSON.parse(JSON.stringify(modelData.rule))
                                rule.enabled = checked
                                dashboard.calls.call("A0.chatSession", "setUsageRule", rule, () => dashboard.done(), (words) => {
                                    dashboard.problem = words
                                    ruleSwitch.follow()
                                })
                            }
                        }
                        SettingRow.Plain {
                            text: "Remove"
                            onClicked: dashboard.calls.call("A0.chatSession", "removeUsageRule", { id: modelData.rule.id }, () => dashboard.done(), (words) => dashboard.problem = words)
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
                        enters: saveRule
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
                                enters: saveRule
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
                        AppField { enters: saveRule; visible: dashboard.ruleHoursOn; width: 72; Accessible.name: "From"; placeholderText: "08:00"; inputMask: "99:99"; text: dashboard.ruleFrom; onTextChanged: dashboard.ruleFrom = text }
                        Label { visible: dashboard.ruleHoursOn; height: 36; verticalAlignment: Text.AlignVCenter; text: "and"; color: Theme.t3; font.pixelSize: Theme.body }
                        AppField { enters: saveRule; visible: dashboard.ruleHoursOn; width: 72; Accessible.name: "To"; placeholderText: "23:00"; inputMask: "99:99"; text: dashboard.ruleTo; onTextChanged: dashboard.ruleTo = text }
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
                        SettingRow.Plain { id: saveRule; filled: true; text: "Save rule"; onClicked: dashboard.saveRule() }
                        SettingRow.Plain { text: "Cancel"; onClicked: { dashboard.ruleForm = false; dashboard.ruleDraft = null } }
                    }
                }
                AppButton {
                    visible: !dashboard.ruleForm
                    Layout.leftMargin: 16
                    Layout.topMargin: 16
                    variant: "secondary"
                    shape: "plus"
                    text: "New rule"
                    onClicked: dashboard.editRule(null)
                }
                Label { visible: dashboard.usageRules !== null; text: dashboard.usageRules === null ? "" : "Hours are the server's time (" + dashboard.usageRules.timeZone + ")."; color: Theme.t3; font.pixelSize: Theme.small; Layout.leftMargin: 16; Layout.topMargin: 8 }
                SectionEnd {}
                SectionTitle { title: "Held chats"; hint: "The chats the rules hold. They go on together, once nothing holds them." }
                Label {
                    visible: dashboard.heldProblem !== ""
                    Layout.fillWidth: true
                    text: dashboard.heldProblem; color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap; Layout.leftMargin: 16; Layout.rightMargin: 16
                }
                Label {
                    visible: dashboard.heldChats === null && dashboard.heldProblem === ""
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                    WaitProbe { name: "dashboard: usage queue"; screen: "dashboard"; waiting: dashboard.heldChats === null && dashboard.heldProblem === "" }
                }
                Label {
                    visible: dashboard.heldProblem === "" && dashboard.heldChats !== null && dashboard.heldChats.chats.length === 0
                    text: "No chat is held: every chat a rule lists runs as you left it."
                    color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                }
                Repeater {
                    model: dashboard.heldProblem !== "" || dashboard.heldChats === null ? [] : dashboard.heldChats.chats
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true; Layout.leftMargin: 16; Layout.rightMargin: 16
                        Label {
                            Layout.fillWidth: true
                            text: (dashboard.running.find((chat) => chat.threadId === modelData.id)?.title
                                  || "A chat (" + modelData.id.slice(0, 8) + ")")
                                  + " · " + D.usageHoldWords(modelData.hold, dashboard.usageRules === null ? [] : dashboard.usageRules.rules.map((entry) => entry.rule), Date.now())
                                  + (modelData.hold.since === undefined ? "" : "\n" + D.usageCacheWords(modelData.hold.since, Date.now()))
                            color: Theme.t1; font.pixelSize: Theme.small; wrapMode: Text.Wrap
                        }
                        SettingRow.Plain {
                            text: "Continue now"
                            onClicked: dashboard.calls.call("A0.chatSession", "continueHeld", { threadId: modelData.id }, dashboard.changedHeld, dashboard.notHeldSo)
                        }
                        SettingRow.Plain {
                            text: "Skip"
                            onClicked: dashboard.calls.call("A0.chatSession", "skipHeld", { threadId: modelData.id }, dashboard.changedHeld, dashboard.notHeldSo)
                        }
                    }
                }
                Label {
                    Layout.fillWidth: true
                    visible: dashboard.heldProblem === "" && dashboard.heldChats !== null && dashboard.heldChats.chats.length > 0
                    text: "Skip leaves a chat paused for you to resume."
                    color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap; Layout.leftMargin: 16
                }
                Label {
                    Layout.fillWidth: true
                    visible: dashboard.heldFailure !== ""
                    text: dashboard.heldFailure
                    color: Theme.bad; font.pixelSize: Theme.small; wrapMode: Text.Wrap; Layout.leftMargin: 16; Layout.rightMargin: 16
                    Accessible.role: Accessible.AlertMessage
                }
                SectionEnd {}
                SectionTitle { title: "Activity"; hint: "What the rules did, newest first." }
                Label {
                    visible: dashboard.usageActivity === null
                    text: "Reading…"; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
                    WaitProbe { name: "dashboard: usage activity"; screen: "dashboard"; waiting: dashboard.usageActivity === null }
                }
                Label {
                    visible: dashboard.usageActivity !== null && dashboard.usageActivity.entries.length === 0
                    text: "Nothing yet: no rule has paused a chat."; color: Theme.t3; font.pixelSize: Theme.body; Layout.leftMargin: 16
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
                Item { implicitHeight: 16 }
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
                        AppChoices {
                            Layout.leftMargin: 16
                            Accessible.name: "Over the last"
                            choices: [{ id: "24h", label: "24 hours" }, { id: "7d", label: "7 days" }, { id: "30d", label: "30 days" }]
                            current: dashboard.statsRange
                            onPicked: (id) => { dashboard.statsRange = id; dashboard.statsDetail = null; dashboard.readStatsDetail() }
                        }
                        Label {
                            WaitProbe { name: "dashboard: statistics of a span"; screen: "dashboard"; waiting: dashboard.statsDetail === null }
                            Layout.fillWidth: true
                            visible: dashboard.statsDetail === null
                            text: "Reading omp's statistics… The first time, omp reads every chat: it can take a minute."
                            color: Theme.t3
                            font.pixelSize: Theme.body
                            wrapMode: Text.Wrap
                            Layout.topMargin: 12
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                        }
                        GridLayout {
                            visible: dashboard.statsDetail !== null
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.topMargin: 12
                            rowSpacing: 8
                            columnSpacing: 16
                            columns: scroll.width >= 448 ? 3 : 2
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
                                ctx.font = `${Theme.small}px "${Theme.sans}"`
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
                                    if (barHeight > 0) {
                                        // Its two upper corners rounded by 3 px, as the web's.
                                        const x = left + i * barWidth + barWidth * 0.1, wide = Math.max(1, barWidth * 0.8)
                                        const y = top + plotHeight - barHeight, turn = Math.min(3, wide / 2, barHeight)
                                        ctx.beginPath()
                                        ctx.moveTo(x, y + barHeight)
                                        ctx.lineTo(x, y + turn)
                                        ctx.quadraticCurveTo(x, y, x + turn, y)
                                        ctx.lineTo(x + wide - turn, y)
                                        ctx.quadraticCurveTo(x + wide, y, x + wide, y + turn)
                                        ctx.lineTo(x + wide, y + barHeight)
                                        ctx.fill()
                                    }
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
                            ChartTip {
                                readonly property var bucket: statsChart.hovered < 0 || dashboard.statsDetail === null ? null
                                    : dashboard.statsDetail.buckets[statsChart.hovered] ?? null
                                visible: bucket !== null
                                x: Math.min(statsChart.width - width, Math.max(0, statsChart.plotLeft + (statsChart.hovered + 0.5) * statsChart.plotBar - width / 2))
                                y: -height - 4
                                nameInk: Theme.t1
                                figureInk: Theme.t3
                                heading: bucket === null ? ""
                                    : Qt.formatDateTime(new Date(bucket.at), dashboard.statsRange === "24h" ? "ddd d MMM, hh:mm AP" : "ddd d MMM")
                                lines: bucket === null ? [] : [{ name: D.dollars(bucket.cost), figure: D.requestWords(bucket.requests) }]
                            }
                        }
                        Label {
                            visible: dashboard.statsDetail !== null && dashboard.statsDetail.buckets.length > 0
                            text: dashboard.statsRange === "30d" || dashboard.statsRange === "7d" ? "Cost per day, the days from midnight UTC, as omp counts them." : "Cost per hour."
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            Layout.leftMargin: 16
                            Layout.topMargin: 4
                        }
                        RowLayout {
                            visible: dashboard.statsDetail !== null && dashboard.statsDetail.models.length > 0
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.topMargin: 12
                            Layout.bottomMargin: 4
                            spacing: 0
                            Label { Layout.fillWidth: true; text: "Model"; color: Theme.t3; font.pixelSize: Theme.small }
                            Label { Layout.preferredWidth: 72; text: "Requests"; color: Theme.t3; font.pixelSize: Theme.small; horizontalAlignment: Text.AlignRight }
                            Label { Layout.preferredWidth: Math.max(84, (parent.width) * 0.284); text: "Cost"; color: Theme.t3; font.pixelSize: Theme.small; horizontalAlignment: Text.AlignRight }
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
                                spacing: 4
                                Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
                                RowLayout {
                                    Layout.fillWidth: true
                                    Layout.bottomMargin: 4
                                    spacing: 0
                                    ColumnLayout {
                                        Layout.fillWidth: true
                                        spacing: 2
                                        Label { Layout.fillWidth: true; text: statsModelRow.modelData.model; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight }
                                        Rectangle {
                                            Layout.fillWidth: true
                                            Layout.preferredHeight: 4
                                            color: "transparent"
                                            Rectangle {
                                                width: parent.width * (statsModelRow.topCost <= 0 ? 0 : statsModelRow.modelData.cost / statsModelRow.topCost)
                                                height: parent.height
                                                radius: 2
                                                color: Theme.series(statsModelRow.index)
                                            }
                                        }
                                    }
                                    Label { Layout.preferredWidth: 72; text: Qt.locale("en_US").toString(statsModelRow.modelData.requests); color: Theme.t2; font.pixelSize: Theme.body; horizontalAlignment: Text.AlignRight }
                                    // As wide as "under $0.01", which at 64 px ran over the requests beside it (round 12).
                                    Label { Layout.preferredWidth: Math.max(84, (parent.width) * 0.284); text: D.dollars(statsModelRow.modelData.cost); color: Theme.t1; font.pixelSize: Theme.body; horizontalAlignment: Text.AlignRight }
                                }
                            }
                        }
                        AppButton {
                            Layout.leftMargin: 16
                            Layout.topMargin: 12
                            Layout.bottomMargin: 16
                            variant: "secondary"
                            text: dashboard.statsStarting ? "Starting omp's statistics…" : dashboard.statsShare === null ? "Show omp's statistics" : "Open omp's statistics"
                            onClicked: dashboard.openStats()
                        }
                    }
                }
                Rectangle {
                    id: speedPart
                    Layout.fillWidth: true
                    radius: Theme.radius(8)
                    color: Theme.panel
                    border.color: Theme.l2
                    implicitHeight: speedContent.implicitHeight + 2
                    /** Its top is in the page's part that shows. */
                    readonly property bool inView: {
                        const shown = scroll.contentY + scroll.height
                        return dashboard.visible && body.height > 0 && y + height > 0 && body.y + mapToItem(body, 0, 0).y < shown
                    }
                    ColumnLayout {
                        id: speedContent
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.leftMargin: 1
                        anchors.rightMargin: 1
                        anchors.topMargin: 1
                        height: implicitHeight
                        spacing: 0
                        SectionTitle { title: "Speed"; hint: "The slow moments you could notice in the app, for each minute you used it: long waits, stutters, things that moved by themselves. Zero is the goal." }
                        SpeedPart {
                            Layout.fillWidth: true
                            Layout.leftMargin: 16
                            Layout.rightMargin: 16
                            Layout.bottomMargin: 16
                            session: dashboard.appSession
                            seen: speedPart.inView
                        }
                    }
                }
                }
                }
                Item { Layout.preferredHeight: 12 }
            }
        }
    }


    // The line under a section with the room the web's leaves over it (`py-4`, a border below).
    component SectionEnd: Rectangle {
        Layout.fillWidth: true
        Layout.topMargin: 16
        implicitHeight: 1
        color: Theme.l2
    }

    component NewTask: AppButton {
        Layout.topMargin: 4
        variant: "secondary"
        shape: "plus"
        text: "New task"
        onClicked: {
            dashboard.taskProblem = ""
            dashboard.taskDraft = ""
            dashboard.editedTask = null
            dashboard.taskWhen = "free"
            dashboard.taskAt = D.localInput(D.inAnHour(Date.now()))
            dashboard.taskTarget = dashboard.firstTarget
            dashboard.taskForm = true
        }
    }
    // A task's button of an icon alone.
    component TaskButton: AppButton {
        property string tip: ""
        variant: "ghost"
        leftPadding: 8
        rightPadding: 8
        Accessible.name: tip
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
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
        // As tall as the tallest beside it, as the web's grid draws them.
        Layout.fillHeight: true
        implicitHeight: compact ? tileColumn.implicitHeight : tileColumn.implicitHeight + 20
        radius: compact ? 0 : Theme.radius(8)
        color: compact ? "transparent" : Theme.panel
        border.color: compact ? "transparent" : Theme.l2
        ColumnLayout {
            id: tileColumn
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.leftMargin: parent.compact ? 0 : 12
            anchors.rightMargin: parent.compact ? 0 : 12
            anchors.topMargin: parent.compact ? 0 : 10
            spacing: parent.compact ? 0 : 2
            Label { text: parent.parent.title; color: Theme.t3; font.pixelSize: Theme.small }
            Label { text: parent.parent.value; color: parent.parent.valueInk; font.pixelSize: parent.parent.compact ? Math.round(16 * Theme.rem) : Math.round(20 * Theme.rem); font.weight: Font.Medium; elide: Text.ElideRight }
            Label { visible: !parent.parent.compact && parent.parent.note !== ""; text: parent.parent.note; color: Theme.t3; font.pixelSize: Theme.small; elide: Text.ElideRight }
        }
    }
}
