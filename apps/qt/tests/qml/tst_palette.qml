import QtQuick
import QtTest
import "." as App

// (`App.`: Qt Quick has a `Palette` too.) The palette's keys: what was typed is sought once for keys that come together, and Enter runs what it found.
Item {
    id: window
    width: 700
    height: 500
    property string ran: ""
    App.Palette {
        id: palette
        rows: ["Open the terminal", "New chat", "Settings", "Zoom in", "Zoom out"].map((label) => ({
            key: label, group: "Commands", label: label, run: () => { window.ran = label }
        }))
    }

    TestCase {
        name: "Palette"
        when: windowShown
        function init() {
            window.ran = ""
            palette.open()
            tryCompare(palette, "opened", true)
        }
        /** A letter that was typed but not sought yet: the window was busy, and the next key came right behind it. */
        function typedJustNow(letter) {
            const field = palette.contentItem.children[0]
            field.insert(field.length, letter)
            compare(palette.query, "")
        }
        function cleanup() { palette.close(); tryCompare(palette, "visible", false) }

        function test_enterRunsTheFirstRowOfWhatWasJustTyped() {
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Down)
            compare(palette.active, 2)
            typedJustNow("z")
            keyClick(Qt.Key_Return)
            tryCompare(window, "ran", "Zoom in")
        }
        function test_endGoesToTheLastRowOfWhatWasJustTyped() {
            keyClick(Qt.Key_End)
            compare(palette.active, 4)
            typedJustNow("z")
            keyClick(Qt.Key_End)
            compare(palette.active, 1)
            keyClick(Qt.Key_Return)
            tryCompare(window, "ran", "Zoom out")
        }
    }
}
