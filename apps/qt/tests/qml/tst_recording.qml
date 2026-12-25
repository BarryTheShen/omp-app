import QtQuick
import QtTest

// `Recording`: the app's one recording is in the box it was begun in, and never goes on unseen.
Item {
    component Box: Item {
        property string place
        readonly property Item slot: Item {}
    }
    Box { id: reply; place: "reply:t1" }
    Box { id: twin; place: "reply:t1" }
    Box { id: chat; place: "" }

    // A window whose app ended while a second part was recorded.
    QtObject {
        id: started
        property string server: "https://here.test"
        property string state: "connecting"
        property string kept: JSON.stringify({
            jobs: [{ recording: "r", startedAt: 1, index: 0, url: "first" }],
            now: { recording: "r", startedAt: 1, place: "reply:t1", index: 1, url: "second", over: false, cancelled: false, send: false }
        })
        property var keptNow: null
        property var asked: []
        signal portAnswered(string tag, bool failed, string answer)
        function keptVoice() { return kept }
        function keepVoice(unsent) { keptNow = JSON.parse(unsent) }
        function voiceFileBase64(url) { return url === "" ? "" : "A".repeat(20000) }
        function removeVoiceFile(url) {}
        function keptAnswer() { return "" }
        function portCall(tag, port, method, args) { asked = asked.concat([method]) }
    }

    TestCase {
        name: "Recording"

        function init() {
            for (const box of [reply, twin, chat]) Recording.went(box)
            Recording.voice.leave()
            reply.place = "reply:t1"
            chat.place = ""
        }
        function settled(phase, home) {
            wait(0)
            compare(Recording.voice.phase, phase)
            compare(Recording.voice.home, home)
        }

        function test_pausesWithItsBoxAndIsThereAgain() {
            Recording.came(reply)
            Recording.begin(reply)
            compare(Recording.voice.parent, reply.slot)
            Recording.went(reply)
            settled("paused", null)
            compare(Recording.words(), "a Workbench thread")
            Recording.came(chat)
            settled("paused", null)
            Recording.came(reply)
            settled("paused", reply)
        }
        function test_goesOnInAnotherBoxOfItsPlace() {
            Recording.came(reply)
            Recording.came(twin)
            Recording.begin(reply)
            Recording.went(reply)
            settled("recording", twin)
        }
        function test_pausesWhenItsBoxShowsAnotherThread() {
            Recording.came(reply)
            Recording.begin(reply)
            reply.place = "reply:t2"
            Recording.look()
            settled("paused", null)
        }
        function test_goesOnInANewChatThatGetsItsId() {
            Recording.came(chat)
            Recording.begin(chat)
            chat.place = "c1"
            Recording.look()
            settled("recording", chat)
            compare(Recording.voice.place, "c1")
        }
        function test_goesOnAfterAStartAndFindsItsBox() {
            Boxes.session = started
            compare(Recording.voice.phase, "sending")
            compare(Recording.voice.tookUp.index, 2)
            compare(Recording.parts.jobs.map((job) => job.url ?? "count " + job.count), ["first", "second", "count 2"])
            compare(started.asked, ["putPiece"])
            wait(0)
            compare(started.keptNow.jobs.length, 3)
            compare(Recording.voice.home, null)
            Recording.came(reply)
            settled("sending", reply)
            Boxes.session = null
            Recording.parts.jobs = []
            Recording.parts.sending = false
        }
        function test_aNewChatLeftForAnotherLosesIt() {
            Recording.came(chat)
            Recording.begin(chat)
            Recording.voice.moved = true
            chat.place = "c2"
            Recording.look()
            settled("paused", null)
            verify(Recording.taken)
        }
    }
}
