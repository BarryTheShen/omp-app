import QtQuick

// A page's calls of the server's ports (`session.portCall`; `session.chatPortCall` for the open chat): each with what
// to do with its answer (`then`, given the result) and with why it failed (`fail`, given the words). Each page has its
// own, and tags its calls with its own prefix, so pages never take each other's answers.
QtObject {
    id: calls
    readonly property string prefix: "call-" + Math.random().toString(36).slice(2) + "-"
    property int asked: 0
    property var waiting: ({})

    function call(port, method, args, then, fail) {
        send(false, port, method, args, then, fail)
    }
    function forChat(port, method, args, then, fail) {
        send(true, port, method, args, then, fail)
    }
    function send(chat, port, method, args, then, fail) {
        // A pane whose session is not made yet (two panes, the palette opened at once): the call fails, as one the server
        // could not answer, instead of a TypeError on the null session.
        if (!session) {
            if (fail) fail("Not connected yet.")
            return
        }
        asked += 1
        const tag = prefix + asked
        const next = Object.assign({}, waiting)
        next[tag] = { then: then, fail: fail }
        waiting = next
        if (chat) session.chatPortCall(tag, port, method, JSON.stringify(args))
        else session.portCall(tag, port, method, JSON.stringify(args))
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
