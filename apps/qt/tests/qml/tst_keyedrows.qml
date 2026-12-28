import QtQuick
import QtTest

// `KeyedRows`: what a row of a list holds stays as the list changes under it.
Item {
    id: window
    width: 200
    height: 300
    property int made: 0

    ListView {
        id: list
        anchors.fill: parent
        KeyedRows { id: rows; view: list; keyOf: (item) => item.id }
        model: rows.model
        delegate: Rectangle {
            id: row
            required property string json
            readonly property var modelData: JSON.parse(json)
            property bool menuOpen: false
            objectName: "row " + modelData.id
            width: 200
            height: 30
            Component.onCompleted: window.made++
        }
    }

    TestCase {
        name: "KeyedRows"
        when: windowShown

        function fill(ids) { rows.items = ids.map((id) => ({ id: id, title: "chat " + id })); list.forceLayout() }
        function row(id) { return findChild(list.contentItem, "row " + id) }

        function cleanup() { window.height = 300 }
        function init() { fill([]); fill([1, 2, 3, 4]); window.made = 0 }

        function test_aRowKeepsWhatItHolds() {
            row(3).menuOpen = true
            fill([3, 1, 2, 4])
            verify(row(3).menuOpen)
            compare(row(3).y, 0)
            fill([5, 1, 3, 4])
            verify(row(3).menuOpen)
            compare(row(3).y - row(5).y, 60)
            compare(window.made, 1)
        }

        function test_whatItSaysChanges() {
            const second = row(2)
            rows.items = [{ id: 1, title: "one" }, { id: 2, title: "two" }]
            list.forceLayout()
            compare(row(2), second)
            compare(second.modelData.title, "two")
            compare(window.made, 0)
        }

        function test_atItsTopANewRowShows() {
            const many = Array.from({ length: 40 }, (_, at) => at + 1)
            // They come in a few at a time.
            fill(many)
            verify(list.count < 40)
            tryCompare(list, "count", 40)
            verify(list.atYBeginning)
            fill([99].concat(many))
            verify(list.atYBeginning)
            compare(row(99).mapToItem(list, 0, 0).y, 0)
            // Further down what is read stays where it is.
            list.contentY += 300
            const at = row(15).mapToItem(list, 0, 0).y
            fill([100, 99].concat(many))
            compare(row(15).mapToItem(list, 0, 0).y, at)
        }

        // Scrolled down, a search that leaves two rows showed none of them, and stayed so.
        function test_aSearchInAListScrolledDownShowsWhatItFound() {
            const many = Array.from({ length: 150 }, (_, at) => at + 1)
            // As tall as the app's: how far the rows left stand from the view's top decides it.
            window.height = 969
            for (const down of [90, 278, 700, 1400, 2600, 3800]) {
                fill(many)
                tryCompare(list, "count", 150)
                list.contentY = list.originY + down
                rows.items = [{ id: 25, title: "chat 25" }, { id: 71, title: "chat 71" }]
                wait(60)
                verify(row(25) !== null && row(71) !== null, "from " + down)
                compare(row(25).mapToItem(list, 0, 0).y, 0)
                compare(row(71).mapToItem(list, 0, 0).y, 30)
            }
        }
    }
}
