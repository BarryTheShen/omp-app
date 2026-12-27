import QtQuick
import QtQuick.Layouts
import QtTest

// `SmoothScroll` declared in a list without more: it lies over that list, takes its wheel, and leaves the layout around it
// and the presses alone.
Item {
    id: window
    width: 300
    height: 400
    property int pressed: -1
    property int hovered: -1

    ColumnLayout {
        anchors.fill: parent
        spacing: 0
        Rectangle { Layout.fillWidth: true; implicitHeight: 40 }
        ListView {
            id: rows
            SmoothScroll { objectName: "rowsWheel" }
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            model: 200
            delegate: Rectangle {
                required property int index
                width: ListView.view.width
                height: 30
                TapHandler { onTapped: window.pressed = index }
                HoverHandler { onHoveredChanged: if (hovered) window.hovered = index }
            }
        }
    }
    Flickable {
        id: outer
        SmoothScroll { objectName: "outerWheel" }
        visible: false
        width: 300
        height: 200
        contentHeight: 1000
        ListView {
            id: inner
            SmoothScroll { objectName: "innerWheel" }
            width: 300
            height: 100
            model: 5
            delegate: Item { height: 30; width: 10 }
        }
    }

    TestCase {
        name: "SmoothScroll"
        when: windowShown

        function init() { rows.contentY = 0; window.pressed = -1; outer.visible = false }

        function test_liesOverItsList() {
            compare(findChild(rows, "rowsWheel").flickable, rows)
            compare(rows.height, 360)
            compare(rows.y, 40)
        }

        function test_aPressRightAfterTheWheelCounts() {
            mouseWheel(rows, 100, 100, 0, -480)
            tryVerify(() => rows.contentY > 40)
            // In the middle of a row (the list rounds to whole pixels under a press, and at an edge that is the next row),
            // and held as long as a finger holds a button: moving on, the list was rows further by then.
            const y = 115 - (rows.contentY + 100) % 30
            mousePress(rows, 100, y)
            const at = rows.contentY
            wait(80)
            mouseRelease(rows, 100, y)
            fuzzyCompare(rows.contentY, at, 1)
            compare(window.pressed, Math.floor((at + y) / 30))
        }

        function test_theRowUnderThePointerIsHovered() {
            mouseMove(rows, 100, 100)
            mouseMove(rows, 100, 105)
            tryCompare(window, "hovered", 3)
        }

        function test_theInnerListFirstThenTheOneAround() {
            outer.visible = true
            waitForRendering(outer)
            mouseMove(inner, 50, 50)
            mouseWheel(inner, 50, 50, 0, -240)
            tryCompare(inner, "contentY", 50)
            compare(outer.contentY, 0)
            mouseWheel(inner, 50, 50, 0, -240)
            tryVerify(() => outer.contentY > 0)
        }
    }
}
