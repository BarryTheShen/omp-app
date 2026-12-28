import QtQuick
import QtTest

// `PagesRow`: the page shown and New page stay in sight, however many pages there are.
Item {
    id: window
    width: 400
    height: 100

    PagesRow { id: row; width: 190; onClosed: (id) => { window.closed = id } }
    property string closed: ""

    TestCase {
        name: "PagesRow"
        when: windowShown

        function pages(count) { return Array.from({ length: count }, (_, at) => ({ id: "p" + at, title: "", url: "about:blank" })) }
        function button(name, item) {
            for (const child of (item || row.contentItem).children) {
                if (child.Accessible.name === name) return child
                const found = button(name, child)
                if (found !== null) return found
            }
            return null
        }
        function inSight(item) {
            const left = item.mapToItem(row, 0, 0).x
            return left >= 0 && left + item.width <= row.width
        }
        // The row lays out its pages with the next frame.
        function show(count, id) { row.pages = pages(count); row.shownId = id; wait(50) }

        function test_newPageAndTheShownPageAreInSight() {
            show(1, "p0")
            verify(inSight(button("New page")))
            for (let count = 2; count <= 4; count++) {
                show(count, "p" + (count - 1))
                verify(row.contentX > 0 && inSight(button("New page")), count + " pages")
            }
            row.width = 170
            tryVerify(() => inSight(button("New page")), 1000, "a narrower panel")
            row.width = 190
            wait(50)
            // The shown page tells its title: a wider one moves New page along, into sight; scrolled by hand the row stays.
            const tell = (title) => { const told = pages(4); told[3].title = title; row.pages = told; wait(50) }
            tell("A longer title")
            verify(inSight(button("New page")), "a longer title")
            tell("Short")
            tell("A longer title")
            verify(inSight(button("New page")), "a longer title again")
            row.contentX = 0
            tell("A longer title still")
            compare(row.contentX, 0)
            show(4, "p3")
            row.contentX = 100
            row.shownId = "p0"
            tryCompare(row, "contentX", 0)
            mouseClick(button("Close the page"))
            compare(window.closed, "p0")
        }
    }
}
