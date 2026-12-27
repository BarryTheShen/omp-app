import QtQuick
import QtTest

// `SheetRow`: a workbook's sheets by name; the one in view is marked and in sight, and Tab brings each there.
Item {
    id: window
    width: 400
    height: 100
    SheetRow {
        id: row
        width: 300
        sheets: ["Summary", "<b>Rent</b>", "A name that goes on and on and on for longer than there is room"].concat(
            Array.from({ length: 9 }, (_, at) => "Sheet " + at)).map((name) => ({ name: name }))
        onPicked: (index) => shown = index
    }
    TestCase {
        name: "SheetRow"
        when: windowShown
        function tabs() {
            const line = row.contentItem.children.find((each) => each.spacing !== undefined)
            return line.children.filter((each) => each.pressedLook !== undefined)
        }
        function inSight(tab) {
            const left = tab.mapToItem(row, 0, 0).x
            return left >= 0 && left + tab.width <= row.width
        }
        function test_theSheetInViewIsInSight() {
            compare(tabs().length, 12)
            compare(tabs()[1].Accessible.name, "<b>Rent</b>")
            compare(tabs()[2].width, 192)
            row.shown = 11
            verify(inSight(tabs()[11]))
            verify(tabs()[11].Accessible.selected && !tabs()[0].Accessible.selected)
            row.shown = 5
            verify(inSight(tabs()[5]))
            // Not at the very edge: the one before is seen to be there.
            verify(tabs()[5].mapToItem(row, 0, 0).x >= 24)
            row.shown = 0
            compare(row.contentX, 0)
            mouseWheel(row, 100, 10, 0, -120)
            verify(row.contentX > 0)
        }
        function test_keysReachEverySheet() {
            row.shown = 0
            tabs()[0].forceActiveFocus(Qt.TabFocusReason)
            for (let at = 1; at < 12; at++) {
                keyClick(Qt.Key_Tab)
                verify(tabs()[at].activeFocus && inSight(tabs()[at]), "sheet " + at)
            }
            keyClick(Qt.Key_Space)
            compare(row.shown, 11)
        }
    }
}
