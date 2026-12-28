import QtQuick
import QtTest

// What a question that waits needs of you (`question-types`): its mark on the thread's card and the menu that changes it,
// the thread's row, and the dashboard's Questions in threads.
Item {
    id: window
    width: 640
    height: 900

    // A server whose answers come when the test gives them.
    QtObject {
        id: server
        property string threads: ""
        property string threadIds: ""
        property string threadEtas: ""
        property string threadShares: ""
        property string questionTypes: ""
        property string questionClocks: ""
        property string thread: ""
        property string dashboardThread: ""
        property string asks: "[]"
        property string plan: ""
        property string proposal: ""
        property var sent: []
        signal threadsAnswered(string tag, string result)
        signal threadsFailed(string tag, string words)
        signal posted(string id, string thread, int ms)
        function threadsCall(tag, method, args) { sent = sent.concat([{ tag: tag, method: method, args: JSON.parse(args) }]) }
        function showThread() {}
        property var serverCan: []
    }
    QtObject {
        id: calls
        property var asked: []
        function call(port, method, args, then, fail) { asked = asked.concat([{ name: port + "." + method, then: then, fail: fail }]) }
    }
    Bench { id: work; session: server }

    Column {
        width: 600
        spacing: 10
        ThreadRow {
            id: row
            width: 600
            bench: work
            thread: ({ id: "one", title: "Release", kind: "task", state: "open", unanswered: 3, progress: null, last: null, updatedAt: 0, unread: 0 })
        }
        ThreadAsk {
            id: ask
            width: 600
            bench: work
            threadId: "one"
            entry: ({ id: "a", questions: [
                { id: "1", question: "Which name?", header: "Name", options: [] },
                { id: "2", question: "Plug the phone in.", options: [] },
                { id: "3", question: "Done?", options: [] },
            ] })
            ask: ({ answers: new Map(), sent: new Set(["3"]) })
        }
        DashboardWaiting {
            id: part
            width: 600
            bench: work
            calls: calls
        }
    }
    SignalSpy { id: opened; target: part; signalName: "opened" }

    TestCase {
        name: "QuestionTypes"
        when: windowShown

        function all(from, test, found) {
            found = found ?? []
            for (const child of from.children) {
                if (!child.visible) continue
                if (test(child)) found.push(child)
                all(child, test, found)
            }
            return found
        }
        function shown(from, text) { return all(from, (one) => one.text === text)[0] ?? null }
        function marks(from) { return all(from, (one) => String(one.Accessible.name).startsWith("Needs of you: ")) }
        function asked(thread, ask, id, words) {
            return { thread: thread, title: "Thread " + thread, chat: "c", chatTitle: "Research", ask: ask, askedAt: Date.now() - 3.5 * 3600000,
                     question: { id: id, question: words, options: [] } }
        }
        /** The menu's line of a type, once the menu is open. */
        function choose(mark, name) {
            mouseClick(mark)
            tryVerify(() => mark.menu !== null && mark.menu.opened)
            compare(mark.menu.itemAt(0).text, "What this needs of you")
            const items = [1, 2, 3].map((at) => mark.menu.itemAt(at))
            compare(items.map((item) => item.text).join(), "Decide,Tell,Do yourself")
            compare(items.filter((item) => item.checked).map((item) => item.text).join(), mark.text)
            mouseClick(items.find((item) => item.text === name))
            tryVerify(() => !mark.menu.visible)
        }

        function init() {
            server.sent = []
            server.questionTypes = ""
            server.questionClocks = ""
            ask.ask = { answers: new Map(), sent: new Set(["3"]) }
            calls.asked = []
            part.questions = null
            part.whole = []
            part.list.readFor = ""
            part.refused = ""
            part.list.reading = false
            opened.clear()
        }

        function test_withoutThem() {
            compare(marks(ask).length, 0)
            verify(shown(row, "3 questions for you") !== null)
            compare(shown(row, "3 to do yourself"), null)
            // Nothing is asked of a server that does not sort them.
            wait(20)
            compare(calls.asked.length, 0)
        }

        function test_row() {
            server.questionTypes = JSON.stringify({ one: { "a/1": "decide", "a/2": "do", "a/3": "tell" } })
            verify(shown(row, "2 questions for you") !== null)
            verify(shown(row, "1 to do yourself") !== null)
            verify(row.Accessible.name.includes("waiting on you: 2 questions, 1 to do yourself"))
            server.questionTypes = JSON.stringify({ one: { "a/1": "do", "a/2": "do", "a/3": "do" } })
            verify(shown(row, "3 to do yourself") !== null)
            compare(all(row, (one) => /for you/.test(one.text)).length, 0)
            compare(row.waiting, true)
        }

        function test_card() {
            server.questionTypes = JSON.stringify({ one: { "a/1": "decide", "a/2": "do" } })
            compare(marks(ask).map((mark) => mark.text).join(), "Decide,Do yourself")
            // Beside the label, before Skip.
            const label = shown(ask, "Name"), mark = marks(ask)[0]
            tryVerify(() => mark.mapToItem(ask, 0, 0).x > label.mapToItem(ask, label.width, 0).x)
            choose(mark, "Tell")
            compare(server.sent.length, 1)
            compare(server.sent[0].method, "setQuestionType")
            compare(server.sent[0].args, { id: "one", ask: "a", questionId: "1", type: "tell" })
            server.threadsFailed(server.sent[0].tag, "It no longer waits.")
            verify(shown(ask, "Not changed: It no longer waits.") !== null)
            // The next try takes the words away.
            choose(marks(ask)[1], "Decide")
            choose(marks(ask)[0], "Tell")
            compare(shown(ask, "Not changed: It no longer waits."), null)
        }

        /** Words that were written to a question go where they can be sent, once it ended without them. */
        function test_wordsLeftGoToTheReplyBox() {
            const drafts = { "1": { picked: [], typed: "Birch", skipped: false }, "2": { picked: [], typed: "Later", skipped: false } }
            Boxes.texts = { "answers:one:a": JSON.stringify(drafts), "reply:one": "Begun here" }
            wait(20)
            compare(Boxes.text("reply:one"), "Begun here")
            ask.ask = { answers: new Map([["1", { picked: [], skipped: true, note: "Withdrawn by the chat: it has a name" }]]), sent: new Set(["1", "3"]) }
            tryVerify(() => Boxes.text("reply:one") === "> Which name?\n\nBirch\n\nBegun here")
            compare(Object.keys(JSON.parse(Boxes.text("answers:one:a"))), ["2"])
            // One answered on its card keeps nothing back: the answer went.
            ask.ask = { answers: new Map([["2", { picked: [], typed: "Done", skipped: false }]]), sent: new Set(["1", "2", "3"]) }
            wait(20)
            compare(Boxes.text("reply:one"), "> Which name?\n\nBirch\n\nBegun here")
            Boxes.texts = {}
        }

        function test_goesAhead() {
            const clock = { at: Date.now() - 1000, pick: "Yes", undo: "Rename <it>." }
            const line = "Goes ahead with “Yes” now if you say nothing."
            const lines = () => all(ask, (one) => String(one.text).startsWith("Goes ahead"))
            compare(lines().length, 0)
            server.questionClocks = JSON.stringify({ one: { "a/1": clock } })
            compare(lines().length, 1)
            verify(lines()[0].text.startsWith(line))
            verify(lines()[0].text.includes("To take it back: Rename &lt;it&gt;."))
            waitForRendering(ask)
            mouseClick(shown(ask, "Wait for me"))
            compare(server.sent[0].method, "stopQuestionClock")
            compare(server.sent[0].args, { id: "one", ask: "a", questionId: "1" })
            server.threadsFailed(server.sent[0].tag, "It no longer waits.")
            verify(shown(ask, "Not changed: It no longer waits.") !== null)
            server.questionClocks = "{}"
            compare(lines().length, 0)
            // It went ahead while the other waits: over what waits, on a card of its own.
            const note = "Nobody had answered in time, so it went ahead. To take it back: Rename it."
            ask.ask = { answers: new Map([["1", { picked: ["Yes"], note: note, skipped: false }]]), sent: new Set(["1", "3"]) }
            verify(shown(ask, "Went ahead") !== null)
            verify(shown(ask, note) !== null)
            verify(shown(ask, "Waiting on you · 1 question") !== null)
        }

        function test_clockedLast() {
            server.questionTypes = JSON.stringify({ one: { "a/1": "decide", "a/2": "decide" } })
            server.questionClocks = JSON.stringify({ one: { "a/1": { at: Date.now() - 1000, pick: "Yes", undo: "Say so." } } })
            tryVerify(() => calls.asked.length === 1)
            calls.asked[0].then({ questions: [asked("one", "a", "1", "Which name?"), asked("one", "a", "2", "Plug the phone in.")] })
            const rows = () => all(part, (one) => one.objectName === "waiting-question")
            tryVerify(() => rows().length === 2)
            compare(rows().map((one) => one.text).join(), "Plug the phone in.,Which name?")
            verify(shown(rows()[1], "goes ahead now · 3h · Research · Thread one") !== null)
        }

        function test_section() {
            server.questionTypes = JSON.stringify({ one: { "a/1": "decide", "a/2": "do" } })
            verify(shown(part, "Reading…") !== null)
            tryVerify(() => calls.asked.length === 1)
            compare(calls.asked[0].name, "A0.threads.waiting")
            calls.asked[0].then({ questions: [asked("one", "a", "1", "Which name?"), asked("one", "a", "2", "Plug the phone in.")] })
            const rows = () => all(part, (one) => one.objectName === "waiting-question")
            tryVerify(() => rows().length === 2)
            compare(rows().map((one) => one.text).join(), "Which name?,Plug the phone in.")
            verify(shown(part, "Tell") === null)
            verify(shown(rows()[0], "3h · Research · Thread one") !== null)
            waitForRendering(part)
            mouseClick(rows()[1], 40, 10)
            compare(opened.count, 1)
            compare([0, 1].map((at) => opened.signalArguments[0][at]).join(), "one,a")
            // Moved: it is among the others at once.
            choose(marks(rows()[1])[0], "Decide")
            compare(opened.count, 1)
            compare(server.sent[0].args.type, "decide")
            server.questionTypes = JSON.stringify({ one: { "a/1": "decide", "a/2": "decide" } })
            tryVerify(() => shown(part, "Do yourself") === null)
            compare(rows().length, 2)
            server.threadsFailed(server.sent[0].tag, "It no longer waits.")
            tryVerify(() => shown(part, "Not changed: It no longer waits.") !== null)
            // One more asked is read; one the server does not name is not asked for again and again.
            server.questionTypes = JSON.stringify({ one: { "a/1": "decide" }, two: { "b/1": "tell" } })
            tryVerify(() => calls.asked.length === 2)
            calls.asked[1].then({ questions: [asked("one", "a", "1", "Which name?")] })
            wait(20)
            compare(calls.asked.length, 2)
            // All answered.
            server.questionTypes = "{}"
            tryVerify(() => shown(part, "No thread waits for you.") !== null)
        }

        function test_moreOfAGroup() {
            const types = {}, questions = []
            for (let at = 0; at < 7; at++) {
                types["a/" + at] = "tell"
                questions.push(asked("one", "a", String(at), "Question " + at))
            }
            server.questionTypes = JSON.stringify({ one: types })
            tryVerify(() => calls.asked.length === 1)
            calls.asked[0].then({ questions: questions })
            const rows = () => all(part, (one) => one.objectName === "waiting-question")
            tryVerify(() => rows().length === 5)
            waitForRendering(part)
            mouseClick(shown(part, "Show 2 more"))
            tryVerify(() => rows().length === 7)
            waitForRendering(part)
            mouseClick(shown(part, "Show fewer"))
            tryVerify(() => rows().length === 5)
        }
    }
}
