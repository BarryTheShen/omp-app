import QtQuick
import QtTest

// `Bench`: what one thread's change on its way holds back.
Item {
    id: window
    width: 400
    height: 300

    // A server whose answers come when the test gives them.
    QtObject {
        id: server
        property string threads: ""
        property string threadIds: ""
        property string threadEtas: ""
        property string threadShares: '{"one":{"with":["b"]},"two":{"with":["b"]}}'
        property string thread: ""
        property string dashboardThread: ""
        property string threadsProblem: ""
        property string chatId: "a"
        property string chatProblem: ""
        property string plan: ""
        property string proposal: ""
        property string requests: "[]"
        property var sent: []
        signal threadsAnswered(string tag, string result)
        signal threadsFailed(string tag, string words)
        signal posted(string id, string thread, int ms)
        function threadsCall(tag, method, args) { sent = sent.concat([{ tag: tag, method: method, args: JSON.parse(args) }]) }
        function showThread() {}
        function serverHas(capability) { return false }
    }
    Bench { id: work; session: server; here: "a" }
    component Chips: ThreadChats {
        required property string thread
        bench: work
        summary: ({ id: thread, owner: "a" })
        busy: work.threadsBusy.includes(thread)
        room: 380
    }
    Column {
        Chips { id: one; thread: "one" }
        Chips { id: two; thread: "two" }
    }

    TestCase {
        name: "Bench"
        when: windowShown

        function cross(chips) {
            const found = []
            const look = (item) => {
                for (const child of item.children) {
                    if (child.clicked !== undefined && child.Accessible.name.startsWith("Stop sharing with")) found.push(child)
                    look(child)
                }
            }
            look(chips)
            compare(found.length, 1)
            return found[0]
        }

        function test_aChangeOfOneThreadHoldsBackItsOwnButtonsOnly() {
            mouseClick(cross(one))
            compare(server.sent.length, 1)
            verify(!cross(one).enabled)
            // Another thread's works while that one is on its way.
            mouseClick(cross(two))
            compare(server.sent.map((call) => call.args), [{ id: "one", chat: "b", on: false }, { id: "two", chat: "b", on: false }])
            server.threadsAnswered(server.sent[0].tag, "{}")
            verify(cross(one).enabled)
            verify(!cross(two).enabled)
            server.threadsFailed(server.sent[1].tag, "No.")
            verify(cross(two).enabled)
            compare(work.threadProblem, "No.")
        }
    }
}
