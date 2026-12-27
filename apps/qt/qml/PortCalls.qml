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
    // The questions this page has an answer to, a kept one or the server's own. From then on what is kept is no news to it,
    // and may be from before a change the page has shown since: a device just renamed had its old name back for a moment.
    property var shown: ({})
    // A page that was closed stands a moment longer, but knows the app no more: nothing is told to it.
    Component.onDestruction: waiting = ({})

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
    /** A change that shows from the press on (`session.press` says what `change` has, `pressed.mjs` shows it). */
    function press(change, then, fail) {
        const tag = ask(then, fail)
        if (tag !== "") session.press(tag, JSON.stringify(change))
    }
    function send(chat, port, method, args, then, fail) {
        const question = JSON.stringify(args)
        const key = port + "." + method + question
        const tag = ask(then, fail, key)
        if (tag === "") return
        if (chat) session.chatPortCall(tag, port, method, question)
        else session.portCall(tag, port, method, question)
        if (!shown[key]) showLast(key, session.keptAnswer(port, method, question, chat), tag)
    }
    /** The tag a call goes under; "" when it cannot go. `key`: the question it asks, where that has a last answer. */
    function ask(then, fail, key) {
        // A part whose session is not made yet: the call fails, as one the server
        // could not answer, instead of a TypeError on the null session.
        if (!session) {
            if (fail) fail("Not connected yet.")
            return ""
        }
        asked += 1
        const tag = prefix + asked
        const next = Object.assign({}, waiting)
        next[tag] = { then: then, fail: fail, key: key }
        waiting = next
        return tag
    }

    function showLast(key, last, tag) {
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
            if (failed) {
                one.fail(answer)
                return
            }
            if (one.key !== undefined) calls.shown[one.key] = true
            one.then(JSON.parse(answer))
        }
    }
}
