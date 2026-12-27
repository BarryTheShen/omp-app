import QtQuick
import QtTest

// `SteadyList` with rows as uneven as a thread's (40 to 1,500 px), some of which grow once built. Run with
// `tests/qml/run.sh` (Qt's own `qmltestrunner`; the app's Theme is a stand-in there).
Item {
    id: window
    width: 400
    height: 600

    ListModel { id: rows }
    Component {
        id: listOf
        SteadyList {
            id: steady
            anchors.fill: parent
            model: rows
            onFillingChanged: if (!filling) window.shownWith = window.built
            header: Item { implicitHeight: 20 }
            footer: Item { implicitHeight: 12 }
            delegate: SteadyRow {
                id: row
                required property int tall
                required property string name
                list: steady
                sourceComponent: Rectangle {
                    objectName: row.name
                    readonly property bool shows: row.name !== window.empty
                    implicitHeight: row.tall
                    Component.onCompleted: window.built += 1
                }
            }
        }
    }
    Loader { id: timeline; anchors.fill: parent }
    property int built: 0
    /** How many rows were built when what the view shows was in. */
    property int shownWith: 0
    /** The row with nothing to show. */
    property string empty: ""

    TestCase {
        name: "SteadyList"
        when: windowShown

        function fill(count) {
            timeline.sourceComponent = undefined
            rows.clear()
            window.built = 0
            for (let at = 0; at < count; at++) rows.append({ name: "row" + at, tall: 40 + (at * 7919) % 1460 })
            timeline.sourceComponent = listOf
            return timeline.item
        }
        function topNow(list, name) {
            const row = findChild(list, name)
            return row === null ? null : Math.round(row.mapToItem(list, 0, 0).y)
        }
        /** Where a row's top is in the view, once laid out. */
        function topOf(list, name) {
            waitForRendering(list)
            return topNow(list, name)
        }
        /** A row that is still being built comes in at `y`. */
        function comesIn(list, name, y) {
            for (let tries = 0; tries < 200 && topNow(list, name) !== y; tries++) wait(10)
            compare(topNow(list, name), y)
        }
        function whole(list) { tryVerify(() => list.first === 0 && list.last === list.count && !list.building, 20000) }

        function test_comesBackWhereItWasLeft() {
            const list = fill(120)
            list.show(60)
            tryVerify(() => !list.filling)
            list.go(list.contentY + 130)
            const left = list.place()
            verify(left !== null)
            const name = "row" + left.index
            const top = topOf(list, name)
            compare(Math.round(left.under), top)
            const again = fill(120)
            again.show(left.index, left.under)
            tryVerify(() => !again.filling)
            compare(topOf(again, name), top)
            whole(again)
            compare(topOf(again, name), top)
            again.toEnd()
            compare(again.place(), null)
        }

        function test_aRowWithNothingToShowTakesNoRoomAndComesInItsPlace() {
            window.empty = "row1"
            const list = fill(6)
            list.show(0)
            whole(list)
            const under = 20 + findChild(list, "row0").height + list.spacing
            compare(topOf(list, "row2"), under)
            window.empty = ""
            compare(topOf(list, "row1"), under)
            compare(topNow(list, "row2"), under + findChild(list, "row1").height + list.spacing)
        }

        function test_opensAtItsEnd() {
            const list = fill(120)
            list.show(-1)
            tryVerify(() => !list.filling)
            // What the view shows, before any other.
            verify(window.shownWith < 8, "built " + window.shownWith)
            const last = findChild(list, "row119")
            compare(topOf(list, "row119"), 600 - 12 - last.height)
            whole(list)
            compare(topOf(list, "row119"), 600 - 12 - last.height)
            compare(window.built, 120)
            verify(list.atYEnd)
        }

        function test_opensOnARow() {
            const list = fill(120)
            list.show(70)
            comesIn(list, "row70", 0)
            whole(list)
            compare(topOf(list, "row70"), 0)
            verify(!list.atEnd)
        }

        function test_opensOnTheLastRow() {
            // Less than a view after it: it is as far up as the end lets it.
            const list = fill(30)
            list.show(29)
            whole(list)
            compare(Math.round(list.contentY), Math.round(list.contentHeight - list.height))
            verify(topOf(list, "row29") >= 0)
        }

        function test_whatIsReadStays() {
            const list = fill(40)
            list.show(20)
            whole(list)
            list.go(list.contentY + 130)
            const at = topOf(list, "row21")
            // One above the view grows (a picture came), one goes, and one comes.
            rows.setProperty(3, "tall", 900)
            compare(topOf(list, "row21"), at)
            rows.remove(5)
            compare(topOf(list, "row21"), at)
            rows.insert(2, { name: "late", tall: 333 })
            compare(topOf(list, "row21"), at)
        }

        function test_theEndIsFollowedUntilTheReaderLeavesIt() {
            const list = fill(20)
            list.show(-1)
            whole(list)
            rows.append({ name: "next", tall: 250 })
            comesIn(list, "next", 600 - 12 - 250)
            rows.setProperty(20, "tall", 400)
            compare(topOf(list, "next"), 600 - 12 - 400)
            list.go(list.contentY - 700)
            const at = list.contentY
            rows.append({ name: "after", tall: 100 })
            waitForRendering(list)
            compare(list.contentY, at)
            list.toEnd()
            comesIn(list, "after", 600 - 12 - 100)
        }

        function test_aScrollUnderWayDoesNotLeaveTheEnd() {
            const list = fill(20)
            list.show(-1)
            whole(list)
            list.go(list.contentY - 900)
            mouseWheel(list, 100, 100, 0, -240)
            waitForRendering(list)
            list.toEnd()
            rows.append({ name: "mine", tall: 250 })
            comesIn(list, "mine", 600 - 12 - 250)
            wait(400)
            compare(topNow(list, "mine"), 600 - 12 - 250)
        }

        function test_fewRowsStartAtTheTop() {
            const list = fill(0)
            rows.append({ name: "only", tall: 50 })
            list.show(-1)
            comesIn(list, "only", 20)
        }

        function test_anotherThreadInItsPlace() {
            const list = fill(50)
            list.show(-1)
            list.clear()
            rows.clear()
            for (let at = 0; at < 60; at++) rows.append({ name: "other" + at, tall: 80 })
            list.show(-1)
            comesIn(list, "other59", 600 - 12 - 80)
            whole(list)
            compare(topOf(list, "other59"), 600 - 12 - 80)
        }
    }
}
