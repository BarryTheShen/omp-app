import QtQuick
import QtTest

// `HelperView`: one of a chat's helpers in the chat's place, with its brief, its numbers, Stop, and the box that writes to
// it alone; without its log, whose place alone is there.
Item {
    id: window
    width: 640
    height: 420

    QtObject {
        id: session
        property string server: "https://omp.example"
        property var serverCan: ["host.helpers", "omp.cmd.wake_subagent"]
        property string chatFolder: "/f"
        property string threadIds: ""
        property var sent: []
        property int readAll: 0
        signal portAnswered(string tag, bool failed, string answer)
        function keptAnswer() { return "" }
        function modelName(provider, id) { return id === "gpt" ? "GPT" : "" }
        function readAllAgents() { readAll += 1 }
        function portCall(tag, port, method, args) { sent = sent.concat([Object.assign({ tag: tag }, JSON.parse(args))]) }
        function answer(failed, answer) { portAnswered(sent[sent.length - 1].tag, failed, answer) }
    }
    Component {
        id: page
        HelperView { width: window.width; height: window.height; session: window.app; place: window.at("One") }
    }
    readonly property alias app: session
    function at(id) { return { id: id, file: "/f/a/" + id + ".jsonl", chat: "a" } }
    SignalSpy { id: back; signalName: "chatWanted" }
    SignalSpy { id: all; signalName: "allWanted" }

    TestCase {
        name: "HelperPage"
        when: windowShown
        property var view

        function agent(id, status, more) {
            return Object.assign({ id: id, index: 0, agent: "task", status: status, lastUpdate: Date.now(), sessionFile: "/f/a/" + id + ".jsonl" }, more)
        }
        readonly property var counted: ({ progress: { durationMs: 12 * 60000, toolCount: 1, tokens: 48000, cost: 0.21, resolvedModel: "x/gpt:high" } })
        function details(agents, unread) { return { todos: [], goal: null, agents: agents, agentsUnread: unread ?? 0 } }

        function init() {
            session.sent = []
            session.readAll = 0
            session.serverCan = ["host.helpers", "omp.cmd.wake_subagent"]
            view = page.createObject(window, { title: "Fix the parser", details: details([agent("One", "running", counted), agent("Two", "completed")]) })
            back.target = view
            all.target = view
            back.clear()
            all.clear()
            tryVerify(() => view.activeFocus)
        }
        function cleanup() { view.destroy() }

        function find(is, item) {
            for (const child of (item ?? view).children) {
                if (!child.visible) continue
                const found = is(child) ? child : find(is, child)
                if (found !== null) return found
            }
            return null
        }
        function named(name) { return find((item) => item.Accessible.name === name || item.text === name) }
        function log() { return findChild(view, "transcript").session }

        function test_its_state_and_numbers_and_the_ways_back() {
            compare(view.name, "One")
            compare(findChild(view, "helper-facts").Accessible.name, "Working · 12 min · 1 tool · 48.0k tokens · $0.210 · GPT · high")
            compare(log().asked.slice(0, 2), ["log of https://omp.example", "/f/a/One.jsonl running"])
            keyClick(Qt.Key_Escape)
            compare(back.count, 1)
            mouseClick(named("Back to Fix the parser"))
            compare(back.count, 2)
            mouseClick(named("All 2 subagents of the chat"))
            compare(all.count, 1)
            // Esc in its box too: it stops nothing.
            const box = findChild(view, "helper-box")
            box.forceActiveFocus()
            keyClick(Qt.Key_Escape)
            compare([back.count, session.sent.length], [3, 0])
        }

        function test_stop_stops_it_alone_and_says_when_it_could_not() {
            mouseClick(named("Stop"))
            compare([session.sent[0].threadId, session.sent[0].method, session.sent[0].params], ["a", "cancel_subagent", { subagentId: "One" }])
            verify(named("Stopping…") !== null)
            session.answer(true, "The link was lost.")
            verify(named("Stop") !== null)
            verify(named("Could not stop it: The link was lost.") !== null)
            view.details = details([agent("One", "aborted", counted)])
            verify(named("Stop") === null)
            verify(findChild(view, "helper-facts").Accessible.name.startsWith("Stopped · 12 min"))
            tryVerify(() => view.activeFocus)
        }

        function test_a_message_goes_to_it_alone_and_comes_back_when_it_did_not_go() {
            const box = findChild(view, "helper-box")
            compare(box.placeholderText, "Message One…")
            box.forceActiveFocus()
            box.text = "wrap up"
            box.cursorPosition = 7
            keyClick(Qt.Key_Return, Qt.ShiftModifier)
            compare([box.text, session.sent.length], ["wrap up\n", 0])
            keyClick(Qt.Key_Return)
            tryCompare(session.sent, "length", 1)
            compare([session.sent[0].method, session.sent[0].params], ["steer_subagent", { subagentId: "One", message: "wrap up" }])
            compare(box.text, "")
            box.text = "and then"
            session.answer(true, "It has ended.")
            tryCompare(box, "text", "wrap up\n\nand then")
            compare(findChild(view, "helper-problem").text, "Not sent: It has ended.")
            // Another one has a box of its own; this one keeps what stands in it.
            view.place = window.at("Two")
            compare(box.text, "")
            compare(findChild(view, "transcript").placeOf, "a Two")
            view.place = window.at("One")
            compare(box.text, "wrap up\n\nand then")
            box.text = ""
        }

        function test_what_its_box_holds_is_kept_over_the_end_of_the_app() {
            const box = findChild(view, "helper-box")
            box.text = "not sent yet"
            compare(Boxes.here["agent:a:One"], "not sent yet")
            box.text = ""
            compare(Boxes.here["agent:a:One"], "")
            // An earlier run left words in this one's.
            Boxes.keepHere("agent:a:Three", "from before")
            view.details = details([agent("Three", "running")])
            view.place = window.at("Three")
            tryCompare(box, "text", "from before")
            box.text = ""
        }

        function test_one_that_has_finished_is_woken_where_the_server_can() {
            view.place = window.at("Two")
            const box = findChild(view, "helper-box")
            compare(findChild(view, "helper-facts").Accessible.name, "Finished")
            compare(box.placeholderText, "It has finished. A message wakes it up.")
            box.text = "once more"
            mouseClick(named("Send"))
            tryCompare(session.sent, "length", 1)
            compare(session.sent[0].method, "wake_subagent")
            session.answer(false, "{}")
            session.serverCan = ["host.helpers"]
            tryVerify(() => !box.visible)
        }

        function test_its_brief_is_one_line_until_it_is_opened() {
            view.details = details([agent("One", "running", { task: "Read the logs\nand say why" })])
            const brief = findChild(view, "helper-brief")
            compare(brief.Accessible.name, "Its brief Read the logs")
            log().agentLog = JSON.stringify({ file: "/f/a/One.jsonl", whole: false, model: null, brief: null, briefProblem: null })
            mouseClick(brief)
            // Its log is read from its end: the beginning is asked for.
            compare(log().asked.filter((what) => what === "brief").length, 1)
            log().agentLog = JSON.stringify({ file: "/f/a/One.jsonl", whole: false, model: null, brief: "Read the logs\nand say why it stopped", briefProblem: null })
            verify(named("Read the logs\nand say why it stopped") !== null)
        }

        function test_an_old_one_is_looked_for_among_all_and_one_that_is_gone_says_so() {
            view.details = details([agent("Two", "completed")], 340)
            compare(session.readAll, 1)
            view.place = { id: "Gone", file: "", chat: "a" }
            view.details = details([agent("Two", "completed")])
            verify(named("This helper is not there any more.") !== null)
            verify(!findChild(view, "helper-box").visible)
        }
    }
}
