import QtQuick
import QtTest
import "helperlist.mjs" as Rows

// A chat's helpers in the chat list: what is followed and read of them while they are unfolded (`ChatHelpers`), how they
// hold still for a hand (`ListHold`), and the rows' own keys and presses.
Item {
    id: window
    width: 260
    height: 500

    QtObject {
        id: session
        property string state: "connected"
        property string chatId: ""
        property var asked: []
        /** What `listSubagents` answers, oldest call first; an answer that is a text is a failure. */
        property var answers: []
        signal portAnswered(string tag, bool failed, string answer)
        signal helpersTold(string chat, string agents)
        signal listSaid(string text, bool problem)
        function keptAnswer() { return "" }
        function portCall(tag, port, method, args) { asked = asked.concat([{ tag: tag, method: method, args: JSON.parse(args) }]) }
        function answer(at, given) { portAnswered(asked[at].tag, typeof given === "string", typeof given === "string" ? given : JSON.stringify(given)) }
    }
    Component { id: helpersOf; ChatHelpers { session: window.session } }
    readonly property alias session: session
    Component { id: holds; ListHold { aims: 60 } }
    Component { id: chatRow; ChatListRow { width: 244; session: window.session } }
    Component { id: helperRow; HelperListRow { width: 244 } }
    SignalSpy { id: folded; signalName: "foldHelpers" }
    SignalSpy { id: opened; signalName: "openWanted" }
    SignalSpy { id: clicked; signalName: "clicked" }

    TestCase {
        name: "Helpers"
        when: windowShown

        readonly property var chat: ({ threadId: "a", sessionFile: "/f/a.jsonl", working: 2, recent: 3 })
        function working(id, minutes) {
            return { id: id, index: 0, agent: "task", status: "running", lastUpdate: Date.now(), sessionFile: "/f/a/" + id + ".jsonl",
                     progress: { durationMs: minutes * 60000, currentToolIntent: "Reading " + id } }
        }
        function ended(id, minutesAgo, status) {
            return { agentId: id, status: status ?? "completed", endedAt: new Date(Date.now() - minutesAgo * 60000).toISOString(), sessionFile: "/f/a/" + id + ".jsonl" }
        }
        function said(helpers) { return JSON.parse(helpers.shown).rows.map((row) => row.name + " " + row.doing).join(", ") }

        function init() {
            session.asked = []
            session.state = "connected"
        }

        function test_there_is_room_until_both_the_working_and_the_ended_are_known() {
            const helpers = createTemporaryObject(helpersOf, window, { chat: chat })
            compare(JSON.parse(helpers.shown), { rows: [], total: null, coming: 3 })
            compare(session.asked[0].args, { sessionFile: "/f/a.jsonl", newest: 8 })
            session.helpersTold("another", JSON.stringify([working("X", 1)]))
            session.helpersTold("a", JSON.stringify([working("One", 5), working("Two", 2)]))
            compare(said(helpers), "One Reading One, Two Reading Two")
            compare(JSON.parse(helpers.shown).coming, 1)
            session.answer(0, { transcripts: [ended("Old", 30, "failed")], total: 41 })
            compare(said(helpers), "One Reading One, Two Reading Two, Old Failed")
            const shown = JSON.parse(helpers.shown)
            compare([shown.coming, shown.total, shown.rows[0].time, shown.rows[0].label], [0, 41, "5 min", "One, Reading One, 5 min"])
        }

        function test_they_stand_still_under_a_hand_once_they_are_there() {
            const helpers = createTemporaryObject(helpersOf, window, { chat: chat, held: true })
            session.helpersTold("a", JSON.stringify([working("One", 5), working("Two", 2)]))
            session.answer(0, { transcripts: [], total: 2 })
            // They come although it is the hand's click that unfolded them.
            compare(said(helpers), "One Reading One, Two Reading Two")
            helpers.chat = Object.assign({}, chat, { working: 1 })
            session.helpersTold("a", JSON.stringify([working("Two", 2)]))
            // Another number of ended ones: they are read again.
            compare(session.asked.length, 2)
            session.answer(1, { transcripts: [ended("One", 0), ended("New", 0)], total: 3 })
            compare(said(helpers), "One Finished, Two Reading Two")
            helpers.held = false
            compare(said(helpers).split(", ")[0], "Two Reading Two")
            compare(JSON.parse(helpers.shown).rows.length, 3)
        }

        function test_a_failed_read_still_shows_who_works_and_the_next_link_asks_again() {
            const helpers = createTemporaryObject(helpersOf, window, { chat: chat })
            session.helpersTold("a", "null")
            session.answer(0, "The link was lost.")
            compare(JSON.parse(helpers.shown), { rows: [], total: 0, coming: 0 })
            session.state = "offline"
            session.state = "connected"
            session.answer(1, { transcripts: [ended("Old", 5)], total: 1 })
            compare(said(helpers), "Old Finished")
        }

        function test_a_mouse_holds_while_it_moves_and_not_while_it_lies_there() {
            const hold = createTemporaryObject(holds, window)
            verify(!hold.held)
            hold.moved(Qt.point(4, 4))
            verify(hold.held)
            tryVerify(() => !hold.held, 1000)
            // A row went by under it.
            hold.moved(Qt.point(4, 4))
            verify(!hold.held)
        }

        function test_the_arrow_and_the_keys_unfold_a_chats_helpers_and_do_not_open_it() {
            const item = { id: "a", title: "Fix the parser", mark: null, menu: true, stop: null, sessionFile: "/f/a.jsonl", helpers: "3 helpers, 2 working", unfolded: false }
            const row = createTemporaryObject(chatRow, window, { item: item })
            folded.target = row
            opened.target = row
            folded.clear()
            opened.clear()
            compare(row.height, 32)
            compare(row.Accessible.name, "Fix the parser, 3 helpers, 2 working")
            const arrow = findChild(row, "helpers")
            compare(arrow.Accessible.name, "3 helpers, 2 working")
            waitForRendering(row)
            compare(arrow.mapToItem(row, 24, 0).x, row.width - 4)
            mouseClick(arrow)
            compare([folded.count, opened.count], [1, 0])
            row.forceActiveFocus()
            keyClick(Qt.Key_Left)
            compare(folded.count, 1)
            keyClick(Qt.Key_Right)
            compare(folded.count, 2)
            row.item = Object.assign({}, item, { unfolded: true })
            keyClick(Qt.Key_Right)
            compare(folded.count, 2)
            keyClick(Qt.Key_Left)
            compare(folded.count, 3)
            mouseClick(row, 40, 8)
            compare(opened.count, 1)
            // Without helpers there is no arrow, and nothing under the title.
            row.item = { id: "a", title: "Fix the parser", mark: null, menu: true, stop: null }
            tryVerify(() => findChild(row, "helpers") === null)
            compare(row.under, "")
        }

        function test_a_helpers_row_says_what_it_does_within_its_height() {
            const now = Date.now()
            const items = Rows.rowsOf("a", [working("One", 5)], now)
            const row = createTemporaryObject(helperRow, window, { item: items[0] })
            compare([row.height, row.Accessible.name], [32, "One, Reading One, 5 min"])
            clicked.target = row
            clicked.clear()
            row.forceActiveFocus()
            keyClick(Qt.Key_Return)
            mouseClick(row)
            compare(clicked.count, 2)
            const all = createTemporaryObject(helperRow, window, { item: { kind: "all", id: "a", text: "All 41", label: "All 41 subagents of Fix the parser" } })
            compare(all.height, 32)
        }
    }
}
