import QtQuick
import QtTest

// `ShownCode`: a code for a new device to scan is asked about while it shows, made anew as it runs out, and taken back.
Item {
    id: window
    width: 100
    height: 100

    // A server whose answers come when the test gives them.
    QtObject {
        id: session
        property var sent: []
        signal portAnswered(string tag, bool failed, string answer)
        function keptAnswer() { return "" }
        function portCall(tag, port, method, args) { sent = sent.concat([{ tag: tag, method: method, args: JSON.parse(args) }]) }
        /** Answers the oldest call of `method` that waits. */
        function answer(method, answer, failed) {
            const one = sent.find((call) => call.method === method)
            sent = sent.filter((call) => call !== one)
            portAnswered(one.tag, failed === true, failed === true ? answer : JSON.stringify(answer))
            return one.args
        }
        function waits(method) { return sent.some((call) => call.method === method) }
    }
    PortCalls { id: ports }
    ShownCode { id: shown; calls: ports }
    Component { id: another; ShownCode { calls: ports } }

    TestCase {
        name: "ShownCode"
        when: windowShown

        function init() {
            session.sent = []
            shown.next.interval = 1
            shown.on = true
        }
        function cleanup() { shown.on = false }
        function give(id) { session.answer("showCode", { id: id, link: "https://omp.example/#scan=" + id, expiresAt: "" }) }
        /** What the server says as it is next asked how the code stands. */
        function says(state) {
            tryVerify(() => session.waits("shownCode"))
            return session.answer("shownCode", state).id
        }
        function hidden() { return session.sent.filter((call) => call.method === "hideCode").map((call) => call.args.id) }

        function test_itIsAskedAboutWhileItShowsAndTakenBackAfter() {
            compare(shown.now.state, "making")
            give("a")
            compare(shown.now, { state: "shown", link: "https://omp.example/#scan=a" })
            compare(says({ state: "shown" }), "a")
            compare(says({ state: "shown" }), "a")
            compare(shown.now.link, "https://omp.example/#scan=a")
            compare(hidden(), [])
            shown.on = false
            compare(hidden(), ["a"])
            session.sent = []
            wait(30)
            compare(session.sent, [])
        }
        function test_aNewOneComesByItselfFiveTimesThenWaitsForAPress() {
            for (const id of ["a", "b", "c", "d"]) {
                give(id)
                says({ state: "over" })
                // The old one's picture stands until the next is there.
                compare(shown.now.link, "https://omp.example/#scan=" + id)
                verify(session.waits("showCode"))
            }
            give("e")
            says({ state: "over" })
            compare(shown.now.state, "over")
            wait(30)
            verify(!session.waits("showCode"))
            verify(!session.waits("shownCode"))
            shown.another()
            compare(shown.now.state, "making")
            give("f")
            says({ state: "over" })
            verify(session.waits("showCode"))
        }
        function test_oneMadeTooLateIsTakenBackAtOnce() {
            shown.on = false
            give("late")
            compare(hidden(), ["late"])
            compare(shown.now.state, "making")
        }
        function test_goneWithItsPageItIsTakenBack() {
            shown.on = false
            session.sent = []
            const one = another.createObject(window)
            one.on = true
            give("page")
            compare(one.now.link, "https://omp.example/#scan=page")
            one.destroy()
            tryVerify(() => hidden().length === 1)
            compare(hidden(), ["page"])
        }
        function test_aQuestionLostWithTheLineIsAskedAgain() {
            give("a")
            tryVerify(() => session.waits("shownCode"))
            session.answer("shownCode", "The app is not connected to its server.", true)
            compare(shown.now.state, "shown")
            compare(says({ state: "shown" }), "a")
        }
        function test_whyNoneWasMadeIsSaid() {
            session.answer("showCode", "No.", true)
            compare(shown.now, { state: "failed", message: "No." })
            shown.another()
            verify(session.waits("showCode"))
        }

        readonly property var asks: ({ state: "asks", requestId: "r", name: "Phone", kind: "iphone-app", number: "123456", machine: null })
        function test_theAnswerShowsAtThePressAndNothingAskedBeforeTakesItBack() {
            give("a")
            says(asks)
            compare(shown.now.name, "Phone")
            tryVerify(() => session.waits("shownCode"))
            shown.answer(true)
            compare(shown.now, { state: "allowed", name: "Phone" })
            session.answer("shownCode", asks)
            compare(shown.now.state, "allowed")
            // A second press answers nothing.
            shown.answer(false)
            compare(session.answer("answerCode", { state: "allowed", name: "Phone" }), { id: "a", requestId: "r", allow: true })
            verify(!session.waits("answerCode"))
            wait(30)
            verify(!session.waits("shownCode"))
        }
        function test_anAnswerThatCameTooLateSaysWhatTheServerSays() {
            give("a")
            says(asks)
            shown.answer(false)
            compare(shown.now.state, "denied")
            session.answer("answerCode", { state: "twice" })
            compare(shown.now.state, "twice")
        }
        function test_aDeviceThatAskedAndIsGoneCannotBeAnswered() {
            give("a")
            says(asks)
            says({ state: "over" })
            compare(shown.now.state, "making")
            shown.answer(true)
            verify(!session.waits("answerCode"))
            give("b")
            compare(shown.now.link, "https://omp.example/#scan=b")
        }
    }
}
