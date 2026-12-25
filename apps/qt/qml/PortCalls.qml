import QtQuick

// A page's calls of the server's ports (`session.portCall`; `session.chatPortCall` for the open chat): each with what
// to do with its answer (`then`, given the result) and with why it failed (`fail`, given the words). Each page has its
// own, and tags its calls with its own prefix, so pages never take each other's answers.
//
// The first time a page asks something the server answered before (`session.keptAnswer`), `then` gets that answer at
// once and the server's own after it: the page shows what it showed last, also after a restart and on a dead link.
QtObject {
    id: calls
    readonly property string prefix: "call-" + Math.random().toString(36).slice(2) + "-"
    property int asked: 0
    property var waiting: ({})
    // The questions this page got a kept answer to.
    property var shown: ({})

    function call(port, method, args, then, fail) {
        send(false, port, method, args, then, fail)
    }
    /**
     * As `call`, for what a page opens anew (a thread picked again, another span of days): its last answer comes first
     * each time, also when another part of the page asked the same.
     */
    function open(port, method, args, then, fail) {
        delete shown[port + "." + method + JSON.stringify(args)]
        call(port, method, args, then, fail)
    }
    /** As `call`, for what the page acts on at once: only the server's own answer. */
    function fresh(port, method, args, then, fail) {
        shown[port + "." + method + JSON.stringify(args)] = true
        call(port, method, args, then, fail)
    }
    function forChat(port, method, args, then, fail) {
        send(true, port, method, args, then, fail)
    }
    /** A change to a to-do, shown at once (`session.todoEdits`); `then` is given the list with it. */
    function editTodo(method, args, then, fail) {
        const tag = ask(then, fail)
        if (tag !== "") session.editTodo(tag, method, JSON.stringify(args))
    }
    function send(chat, port, method, args, then, fail) {
        const tag = ask(then, fail)
        if (tag === "") return
        const question = JSON.stringify(args)
        if (chat) session.chatPortCall(tag, port, method, question)
        else session.portCall(tag, port, method, question)
        showLast(chat, port, method, question, tag)
    }
    /** The tag a call goes under; "" when it cannot go. */
    function ask(then, fail) {
        // A pane whose session is not made yet (two panes, the palette opened at once): the call fails, as one the server
        // could not answer, instead of a TypeError on the null session.
        if (!session) {
            if (fail) fail("Not connected yet.")
            return ""
        }
        asked += 1
        const tag = prefix + asked
        const next = Object.assign({}, waiting)
        next[tag] = { then: then, fail: fail }
        waiting = next
        return tag
    }

    function showLast(chat, port, method, question, tag) {
        const key = port + "." + method + question
        if (shown[key]) return
        const last = session.keptAnswer(port, method, question, chat)
        if (last === "") return
        shown[key] = true
        // After what the page does as it asks (it may say that it reads now), and before anything is drawn.
        Qt.callLater(() => {
            const one = calls.waiting[tag]
            if (one !== undefined) one.then(JSON.parse(last))
        })
    }

    readonly property Connections answers: Connections {
        target: session
        function onPortAnswered(tag, failed, answer) {
            const one = calls.waiting[tag]
            if (one === undefined) return
            const next = Object.assign({}, calls.waiting)
            delete next[tag]
            calls.waiting = next
            if (failed) one.fail(answer)
            else one.then(JSON.parse(answer))
        }
    }
}
