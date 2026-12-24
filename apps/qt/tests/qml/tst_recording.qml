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
