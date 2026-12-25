import QtQuick
import QtTest

// `ThreadRow`: the time a thread's chat gave for its work shows in its row, turns to the warning's colour once it passed,
// and goes while the thread waits on the reader.
Item {
    id: window
    width: 400
    height: 200

    QtObject {
        id: bench
        property var etas: ({})
        property double now: Date.now()
        property var types: null
        function kindIcon(kind) { return "bug" }
    }

    property var thread: ({ id: "one", title: "The scroll bar", kind: "bug", state: "open", unanswered: 0, progress: null, last: null, updatedAt: 0, unread: 0 })

    ThreadRow {
        id: row
        width: 400
        bench: bench
        thread: window.thread
    }

    TestCase {
        name: "ThreadDue"
        when: windowShown

        /** The label with these words, shown; null for none. */
        function shown(text, from) {
            for (const child of (from ?? row).children) {
                if (child.text === text && child.visible) return child
                const found = shown(text, child)
                if (found) return found
            }
            return null
        }
        /** Today at noon: a time an hour on is the same day wherever the test runs. */
        readonly property double noon: new Date().setHours(12, 0, 0, 0)

        function init() {
            bench.now = noon
            bench.etas = {}
        }

        function test_timeOfAThread() {
            compare(shown("by 1:00 PM"), null)
            bench.etas = { one: { at: noon + 3600000 } }
            const due = shown("by 1:00 PM")
            verify(due !== null)
            // The row has room for it.
            tryVerify(() => row.implicitHeight >= due.mapToItem(row, 0, due.height).y)
            const before = String(due.color)
            // An hour later than it said, two hours on.
            bench.etas = { one: { at: noon + 7200000, was: noon + 3600000 } }
            verify(shown("by 2:00 PM, was 1:00 PM") !== null)
            bench.now = noon + 7260000
            const late = shown("due 2:00 PM, was 1:00 PM")
            verify(late !== null)
            verify(String(late.color) !== before)
            verify(row.Accessible.name.includes("due 2:00 PM"))
        }

        function test_whoSharesIt() {
            compare(shown("with Research and Mail"), null)
            row.sharedWith = ["Research", "Mail"]
            const line = shown("with Research and Mail")
            verify(line !== null)
            tryVerify(() => row.implicitHeight >= line.mapToItem(row, 0, line.height).y)
            verify(row.Accessible.name.endsWith(", shared with Research and Mail"))
            row.sharedWith = []
            tryVerify(() => shown("with Research and Mail") === null)
        }

        function test_notWhileItWaitsOnYou() {
            bench.etas = { one: { at: noon + 3600000 } }
            window.thread = Object.assign({}, window.thread, { unanswered: 1 })
            compare(shown("by 1:00 PM"), null)
            window.thread = Object.assign({}, window.thread, { unanswered: 0 })
            verify(shown("by 1:00 PM") !== null)
        }
    }
}
