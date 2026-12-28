import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T

// What Workbench does wherever it shows: the side panel (`Workbench.qml`, one chat's threads), the dashboard
// (`DashboardThreads.qml`, every chat's) and the round of questions (`Round.qml`). It has the list and the open thread as
// the session follows them, and sends what the person changes, writes or answers; what the boxes hold is `Boxes`'. A
// thread (`ThreadView`), a row (`ThreadRow`) and an ask (`ThreadAsk`) work with this and look the same in each place.
Item {
    id: bench
    visible: false
    required property var session
    /** The session of the chat whose Workbench it is: its questions. */
    property var chat: session
    /** Where it shows: the side "panel", the "dashboard" or the "round"; each has a thread of its own open. */
    property string place: "panel"
    readonly property bool panel: place === "panel"
    /** The chat whose Workbench it is; "" for every chat's. */
    property string here: ""
    /** The chat's folder, which file links in threads open in. */
    property string folder: ""
    /** A thread's text or a menu asks for another thread, or to go back to the list: the place shows it. */
    signal openThread(string id)
    signal back()
    /** Why a link in a thread did not open: the window says it. */
    signal said(string text)
    /** What you wrote in a thread went: its box keeps what was typed meanwhile. */
    signal replied(string id, string sent)
    /** The server has a post: `thread` is its thread, `id` the one it showed under until then. */
    signal posted(string id, string thread, int ms)

    /** The place shows: the list is read while it does, and once it shows again. */
    property bool live: true
    property var list: null
    property bool stale: true
    function readList() {
        stale = !live
        if (!live) return
        try {
            list = session.threads === "" ? null : JSON.parse(session.threads)
        } catch (error) {
            list = null
        }
    }
    onLiveChanged: if (stale) readList()
    Component.onCompleted: readList()
    Connections {
        target: bench.session
        function onThreadsChanged() { bench.readList() }
    }
    readonly property var all: list ? list.threads : []
    /** The chat that gets what is written in a thread no chat owns; "" for none. */
    readonly property string mainChat: list && list.mainChat ? list.mainChat : ""
    /** How many sub-threads each thread has (`T.allSubs`). */
    readonly property var subs: T.allSubs(all)
    /** Every thread's id, for linking ids written in texts (`T.linkThreadIds`). */
    readonly property var knownIds: T.knownIds(session.threadIds)
    /** When each open thread's work is there (`T.dueOf`); empty on a server that keeps no times. */
    readonly property var etas: {
        try {
            return JSON.parse(session.threadEtas || "{}")
        } catch (error) {
            return {}
        }
    }
    /** The threads chats share (`T.isOf`); none on a server that shares none (`sharing`). */
    readonly property bool sharing: session.threadShares !== ""
    readonly property var shares: {
        try {
            return JSON.parse(session.threadShares || "{}")
        } catch (error) {
            return {}
        }
    }
    /** What each question that waits needs of the person (`T.typeOf`); null on a server that does not sort them. */
    readonly property var types: {
        try {
            return session.questionTypes === "" ? null : JSON.parse(session.questionTypes)
        } catch (error) {
            return null
        }
    }
    /** The types as the counters take them (`T.toAnswer`): undefined while the server has yet to say them. */
    readonly property var counted: types === null && all.length > 0 && session.serverCan.includes("host.question-types") ? undefined : types
    /** The questions that go ahead by themselves (`T.clockOf`). */
    readonly property var clocks: {
        try {
            return JSON.parse(session.questionClocks || "{}")
        } catch (error) {
            return {}
        }
    }
    /** A question waits for the person after all, from the press on; refused, it goes ahead again (`said`: why). */
    function waitForMe(thread, ask, question, said) {
        said("")
        call("stopQuestionClock", { id: thread, ask: ask, questionId: question }, null, (words) => said(T.notChanged(words)))
    }
    /** The person says what a question needs of them; it shows at the press, and is back when refused (`said`: why). */
    function setType(thread, ask, question, type, said) {
        said("")
        call("setQuestionType", { id: thread, ask: ask, questionId: question, type: type }, null, (words) => said(T.notChanged(words)))
    }
    /** The question or entry a click elsewhere opened its thread for (`{thread, ask}`), until the thread stands at it. */
    property var askWanted: null
    /** Shows a thread, at one of its entries; a quoted answer stands in its question's card. */
    function openEntry(thread, entry) {
        askWanted = entry === undefined ? null : { thread: thread, ask: entry }
        openThread(thread)
    }
    /** The chats a thread is shared with, the one that owns it aside. */
    function chatsWith(id) { return shares[id]?.with ?? [] }
    // As the chat list has it: the threads' own list keeps the name a chat had when it was read (a rename did not show).
    readonly property var names: Window.window && Window.window.chatNames ? Window.window.chatNames : ({})
    function nameOf(chat) { return names[chat] || T.chatName(list, chat) }
    /** The folder a chat works in; "" when the list does not say. */
    function folderOf(chat) { return (list?.chats ?? []).find((one) => one.threadId === chat)?.folder ?? "" }
    readonly property string shownJson: panel ? session.thread : place === "dashboard" ? session.dashboardThread : session.roundThread
    readonly property var shown: {
        try {
            return shownJson === "" ? null : JSON.parse(shownJson)
        } catch (error) {
            return null
        }
    }
    readonly property var chatAsks: {
        if (!panel) return []
        try {
            return JSON.parse(chat.asks || "[]")
        } catch (error) {
            return []
        }
    }
    /** A plan that waits for you, as its chat shows it over the message box (`ChatView`); null for none. */
    readonly property var plan: {
        if (!panel) return null
        try {
            const mode = JSON.parse(chat.plan || "null")
            return mode !== null && mode.enabled === true && chat.proposal !== "" ? JSON.parse(chat.proposal) : null
        } catch (error) {
            return null
        }
    }
    /** How many things stop the chat until you answer. */
    readonly property int stops: chatAsks.length + (plan === null ? 0 : 1)
    /** The request answered here, until its card goes: a second click sent the answer twice. */
    property string answering: ""
    onChatAsksChanged: answering = ""
    Connections {
        target: bench.chat
        function onChatProblemChanged() { bench.answering = "" }
    }
    /** Opens a thread in this place, or none (""). */
    function show(id) {
        session.showThread(place, id)
        threadProblem = ""
    }

    // The time, again each minute: rows that say how long ago something moved stay right.
    property double now: Date.now()
    Timer { interval: 60000; running: true; repeat: true; onTriggered: bench.now = Date.now() }
    onListChanged: now = Date.now()

    // What a send is doing, and what the server refused, in each place.
    property string rowProblem: ""
    /** The threads with a change on its way: their own buttons wait, the others' do not. */
    property var threadsBusy: []
    property string threadProblem: ""
    property string askBusy: ""
    property var askProblems: ({})


    // —— Calls to the server: each with what to do on its answer and on a refusal ——
    readonly property string prefix: place + "-"
    property int callCount: 0
    property var pending: ({})
    function call(method, args, done, failed) { calls([{ method: method, args: args }], done, failed) }
    function calls(list, done, failed) {
        callCount += 1
        const tag = prefix + callCount
        pending[tag] = { list: list, at: 0, done: done, failed: failed, last: null }
        step(tag)
    }
    function step(tag) {
        const job = pending[tag]
        if (job.at >= job.list.length) {
            delete pending[tag]
            if (job.done) job.done(job.last)
            return
        }
        const one = job.list[job.at]
        session.threadsCall(tag, one.method, JSON.stringify(one.args))
    }
    Connections {
        target: bench.session
        function onThreadsAnswered(tag, result) {
            const job = bench.pending[tag]
            if (job === undefined) return
            job.at += 1
            try {
                job.last = JSON.parse(result)
            } catch (error) {
                job.last = null
            }
            bench.step(tag)
        }
        function onThreadsFailed(tag, words) {
            const job = bench.pending[tag]
            if (job === undefined) return
            delete bench.pending[tag]
            if (job.failed) job.failed(words)
        }
        function onPosted(id, thread, ms) { bench.posted(id, thread, ms) }
    }

    // The search's words look through every entry on the server, a moment after the typing stops.
    property string wanted: ""
    property var found: null
    property string foundFor: ""
    function search(words) {
        wanted = words
        if (words !== "" && words !== foundFor) searchSoon.restart()
    }
    /** The threads whose entries hold the words, or null while that is not known. */
    function foundIn(words) { return foundFor === words ? found : null }
    Timer {
        id: searchSoon
        interval: 200
        onTriggered: {
            const words = bench.wanted
            if (words === "") return
            bench.call("search", { query: words }, (result) => {
                if (bench.wanted !== words) return
                bench.found = new Set(result.ids)
                bench.foundFor = words
            }, null)
        }
    }

    /** A row's pin, rename, kind or close: a refusal is said above the list until the next one. */
    function edit(method, args) {
        rowProblem = ""
        call(method, args, null, (words) => { bench.rowProblem = words })
    }
    /** The open thread's state, title, kind or tags. */
    function threadEdit(method, args) {
        threadsBusy = threadsBusy.concat([args.id])
        threadProblem = ""
        const over = () => {
            const at = bench.threadsBusy.indexOf(args.id)
            bench.threadsBusy = bench.threadsBusy.filter((_, one) => one !== at)
        }
        call(method, args, over, (words) => { over(); bench.threadProblem = words })
    }
    function reply(id, text, typed, images) {
        threadProblem = ""
        const args = images !== undefined && images.length > 0 ? { id: id, text: text, images: images } : { id: id, text: text }
        session.post("message", JSON.stringify(args))
        replied(id, typed)
    }
    /** What an ask's card says went wrong; "" for nothing. */
    function askSaid(ask, words) {
        const next = Object.assign({}, askProblems)
        next[ask] = words
        askProblems = next
    }
    function sendAnswers(ask, keptKey, list) {
        askBusy = ask
        askSaid(ask, "")
        // The other questions' answers stay, also what was written in them while these were on their way.
        const sent = list.filter((one) => one.method === "answer").map((one) => one.args.questionId)
        const kept = () => T.withoutAnswers(T.keptAnswers(Boxes.value(keptKey)), sent) ?? undefined
        calls(list, () => { bench.askBusy = ""; Boxes.keepValue(keptKey, kept()) }, (words) => {
            bench.askBusy = ""
            bench.askSaid(ask, words)
        })
    }
    /** Whether the keys are in a text field, which takes the letters (Workbench's keys, `wbkeys.mjs`). */
    function typing() {
        const focused = bench.Window.activeFocusItem
        return focused !== null && focused.cursorPosition !== undefined
    }

    // Each kind's icon and each event's, the web's (`KIND_ICONS` and the timeline's in `WorkbenchPanel.tsx`): `Icon.qml`
    // names; none for one the web does not know either.
    function kindIcon(kind) {
        return ({ "new": "circle-dashed", bug: "bug", feature: "sparkles", task: "list-checks",
                  question: "message-circle-question-mark", briefing: "newspaper" })[kind] ?? ""
    }
    function eventIcon(icon) {
        return ({ open: "circle-dot", closed: "circle-check", steps: "list-checks", link: "chevron-right", tag: "tag",
                  title: "pencil" })[icon] ?? ""
    }

    /** What stops the chat until you answer, as above its message box and answered in either place. */
    property Component stopsComponent: Component {
        ColumnLayout {
            spacing: 6
            Label { text: "The chat waits for you"; color: Theme.warn; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
            AskCard {
                Layout.fillWidth: true
                visible: bench.chatAsks.length > 0
                request: bench.chatAsks.length > 0 ? bench.chatAsks[0] : ({ id: "", method: "", params: {}, title: "" })
                waiting: Math.max(0, bench.chatAsks.length - 1)
                busy: bench.answering !== "" && bench.answering === request.id
                maxHeight: 420
                onAnswered: (answer) => {
                    bench.answering = request.id
                    bench.chat.answer(request.id, JSON.stringify(answer))
                }
            }
            Loader {
                Layout.fillWidth: true
                active: bench.plan !== null
                visible: active
                sourceComponent: PlanProposal { session: bench.chat; proposal: bench.plan }
            }
        }
    }
}
