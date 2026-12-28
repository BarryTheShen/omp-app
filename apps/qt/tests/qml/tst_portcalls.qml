import QtQuick
import QtTest

// `PortCalls`: what a page is told of the last answer that was kept, and of the server's own.
Item {
    id: window
    width: 100
    height: 100

    // A server whose answers come when the test gives them; `kept` is the last one the app has of any question.
    QtObject {
        id: session
        property var sent: []
        property string kept: ""
        property string heard: ""
        signal portAnswered(string tag, bool failed, string answer)
        function keptAnswer() { return kept }
        function portCall(tag) { sent = sent.concat([tag]) }
        function answer(words) { portAnswered(sent.shift(), false, JSON.stringify(words)) }
        function fail(why) { portAnswered(sent.shift(), true, why) }
    }
    Component { id: page; PortCalls {} }
    // A page that asks as it opens, and needs the app for what it does with the answer.
    Component {
        id: asking
        Item {
            readonly property PortCalls calls: PortCalls {}
            Component.onCompleted: calls.call("Devices", "list", {}, (answer) => session.heard = answer, () => {})
        }
    }
    Loader { id: place }

    TestCase {
        name: "PortCalls"
        when: windowShown

        property var ports: null
        property var told: []

        function init() {
            session.sent = []
            session.kept = ""
            told = []
            ports = page.createObject(window)
        }
        function cleanup() { ports.destroy() }
        function ask(how) { ports[how]("Devices", "list", {}, (answer) => told.push(answer), (why) => told.push("failed: " + why)) }
        /** What the page was told, once all that is on its way is there. */
        function heard() { wait(0); return told }

        function test_theLastAnswerComesFirstAndTheServersOwnAfterIt() {
            session.kept = '"from last time"'
            ask("call")
            compare(heard(), ["from last time"])
            session.answer("now")
            compare(heard(), ["from last time", "now"])
        }

        function test_onceAnsweredThePageIsToldNothingKept() {
            ask("call")
            session.answer("First laptop")
            // The app keeps that answer; the page changes the name, and asks again.
            session.kept = '"First laptop"'
            ask("call")
            compare(heard(), ["First laptop"])
            session.answer("Old laptop")
            compare(heard(), ["First laptop", "Old laptop"])
        }

        function test_whatIsKeptByTheNextTimeIsShownWhileThePageHasNoAnswer() {
            ask("call")
            session.fail("not connected")
            session.kept = '"from last time"'
            ask("call")
            compare(heard(), ["failed: not connected", "from last time"])
        }

        function test_aThingOpenedAnewShowsItsLastAnswerEachTime() {
            ask("open")
            session.answer("one")
            session.kept = '"one"'
            ask("open")
            compare(heard(), ["one", "one"])
        }

        function test_aPageClosedAsItAskedIsToldNothing() {
            failOnWarning(/./)
            session.kept = '"from last time"'
            place.sourceComponent = asking
            tryCompare(session, "heard", "from last time")
            session.heard = ""
            place.sourceComponent = null
            place.sourceComponent = asking
            place.sourceComponent = null
            session.answer("now")
            wait(0)
            compare(session.heard, "")
        }

        function test_aFreshCallHasOnlyTheServersOwn() {
            session.kept = '"from last time"'
            ask("fresh")
            compare(heard(), [])
            session.answer("now")
            compare(heard(), ["now"])
        }
    }
}
