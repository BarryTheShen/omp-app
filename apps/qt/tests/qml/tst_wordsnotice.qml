import QtQuick
import QtTest

// `WordsNotice`: what the server checks your words with was replaced; it stays until you say that you did it, or put it
// away for this run.
Item {
    id: window
    width: 600
    height: 200
    property int taken: 0
    Component {
        id: made
        WordsNotice {
            width: 560
            other: "m2"
            onTaken: { window.taken += 1; other = "" }
        }
    }
    TestCase {
        name: "WordsNotice"
        when: windowShown
        property var notice
        function button(name, item) {
            for (const child of (item ?? notice).children) {
                if (child.clicked !== undefined && child.Accessible.name === name) return child
                const under = button(name, child)
                if (under !== null) return under
            }
            return null
        }
        function init() { window.taken = 0; notice = made.createObject(window); waitForRendering(notice) }
        function cleanup() { notice.destroy() }

        function test_itStaysUntilYouSayYouDidIt() {
            verify(notice.visible)
            verify(notice.Accessible.description.startsWith("What tells your own words from others' was replaced"))
            button("I set it up anew").forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Space)
            compare(window.taken, 1)
            verify(!notice.visible)
        }
        function test_putAwayItIsGoneForThisRun() {
            mouseClick(button("Dismiss"))
            verify(!notice.visible)
            compare(window.taken, 0)
            // A new link says it again.
            notice.other = ""
            notice.other = "m2"
            verify(!notice.visible)
            // Another server's, or this one's replaced once more, is news.
            notice.other = "m3"
            verify(notice.visible)
        }
        function test_nothingChangedNothingSaid() {
            notice.other = ""
            verify(!notice.visible)
        }
    }
}
