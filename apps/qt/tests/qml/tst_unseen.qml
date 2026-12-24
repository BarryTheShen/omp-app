import QtQuick
import QtTest

// A control that shows only while its row is pointed at: a finger, which points at nothing, never presses it unseen.
Item {
    id: window
    width: 700
    height: 100
    property string shown: ""
    property int taps: 0
    property string closed: ""
    QtObject {
        id: session
        property string workspaces: JSON.stringify([{ id: "a", title: "First", active: true }, { id: "b", title: "Second" }])
        function activateWorkspace(id) { window.shown = id; window.taps += 1 }
        function closeWorkspace(id) { window.closed = id }
    }
    WorkspaceStrip {
        id: strip
        width: parent.width
        appSession: session
        chats: []
        openTitle: ""
    }

    TestCase {
        name: "Unseen"
        when: windowShown
        function init() {
            window.shown = ""
            window.closed = ""
            mouseMove(window, 690, 90)
        }
        /** The second tab, and where its × is. */
        function second() {
            const tab = strip.children[0].contentItem.children[0].children[1]
            compare(tab.label, "Second")
            return tab
        }
        function test_aFingerOnTheCrossThatIsNotShownPicksTheTab() {
            const tab = second()
            const x = tab.width - 14
            touchEvent(tab).press(1, tab, x, 16).commit()
            touchEvent(tab).release(1, tab, x, 16).commit()
            tryCompare(window, "shown", "b")
            compare(window.closed, "")
            compare(window.taps, 1)
        }
        function test_thePointerShowsItAndClosesTheTab() {
            const tab = second()
            mouseMove(tab, 20, 16)
            mouseMove(tab, tab.width - 14, 16)
            mouseClick(tab, tab.width - 14, 16)
            tryCompare(window, "closed", "b")
        }
    }
}
