import QtQuick
import QtTest

// `TablePage`: the rows and columns in view, the order of a column, the keys, and the words when there is nothing.
Item {
    id: window
    width: 420
    height: 300
    QtObject {
        id: link
        property var asked: []
        signal tableOrdered(int column, bool down, string rows)
        function orderTable(column, down) { asked = asked.concat([[column, down]]) }
    }
    Component { id: made; TablePage { anchors.fill: window; session: link; name: "a.csv" } }
    TestCase {
        name: "TablePage"
        when: windowShown
        function all(item, is, found) {
            for (const child of item.children) {
                if (!child.visible) continue
                if (is(child)) found.push(child)
                all(child, is, found)
            }
            return found
        }
        function named(page, name) { return all(page, (each) => each.Accessible.name === name, [])[0] ?? null }
        function cells(page) { return all(page, (each) => each.Accessible.role === Accessible.Cell, []) }
        /** `rows` rows and `columns` columns; a field is `r<row>c<column>`. */
        function parts(rows, columns, total) {
            const pieces = []
            for (let from = 0; from < rows; from += 50) {
                const piece = []
                for (let row = from; row < Math.min(rows, from + 50); row++) piece.push(Array.from({ length: columns }, (_, at) => "r" + row + "c" + at))
                pieces.push(JSON.stringify(piece))
            }
            return { head: Array.from({ length: columns - 1 }, (_, at) => "Head " + at), columns: Array.from({ length: columns }, (_, at) => [8, at === 1]),
                total: total ?? rows, count: rows, piece: 50, pieces: pieces }
        }
        function open(parts) {
            link.asked = []
            const page = createTemporaryObject(made, window, { parts: parts })
            waitForRendering(page)
            return page
        }
        function test_onlyWhatIsInViewIsMade() {
            const page = open(parts(5000, 200, 350000))
            verify(cells(page).length < 200, cells(page).length + " cells")
            verify(named(page, "r0c0") !== null)
            compare(page.shown.held.length, 1)
            verify(all(page, (each) => /^The first 5.?000 of 350.?000 rows\.$/.test(each.text ?? ""), []).length === 1)
            const list = named(page, "a.csv as a table")
            mouseClick(named(page, "r1c0"))
            verify(list.activeFocus)
            keyClick(Qt.Key_End)
            tryVerify(() => named(page, "r4999c0") !== null)
            for (let press = 0; press < 30; press++) keyClick(Qt.Key_Right)
            tryVerify(() => named(page, "r4999c15") !== null && named(page, "r4999c0") === null)
            verify(cells(page).length < 200)
            // A column without a name in the header.
            list.contentX = list.contentWidth - list.width
            tryVerify(() => named(page, "Column 200") !== null)
        }
        function test_aColumnsOrder() {
            const page = open(parts(60, 3))
            const head = named(page, "Head 1")
            mouseClick(head)
            compare(link.asked, [[1, false]])
            compare(head.Accessible.description, "smallest first")
            link.tableOrdered(1, false, JSON.stringify([59, 0].concat(Array.from({ length: 58 }, (_, at) => at + 1))))
            const first = () => cells(page).filter((each) => each.text === "r59c0" && each.mapToItem(page, 0, 0).y < 50).length === 1
            tryVerify(first)
            mouseClick(head)
            compare(head.Accessible.description, "largest first")
            // An answer to the press before is not this one's.
            link.tableOrdered(1, false, "[]")
            verify(page.ordering)
            mouseClick(head)
            compare(link.asked.length, 2)
            compare(page.order, null)
            compare(head.Accessible.description, "not in order")
            tryVerify(() => !first())
            // By the keys, and of another version of the file too.
            head.forceActiveFocus()
            keyClick(Qt.Key_Return)
            compare(page.sorted, 1)
            page.parts = parts(3, 3)
            compare(link.asked.length, 4)
            page.parts = parts(3, 1)
            compare(page.sorted, -1)
        }
        function test_aRowMayHaveFewerFields() {
            const one = parts(1, 3)
            one.pieces = ['[["only"]]']
            const page = open(one)
            verify(named(page, "only") !== null)
            compare(cells(page).filter((each) => each.text === "").length, 2)
        }
        function test_nothingToShow() {
            verify(named(open({ unread: true }), "This table could not be read. Source shows what is in the file.") !== null
                || all(window, (each) => each.text === "This table could not be read. Source shows what is in the file.", []).length === 1)
            open({ head: [], columns: [], total: 0, count: 0, piece: 50, pieces: [] })
            compare(all(window, (each) => each.text === "This table is empty.", []).length, 1)
        }
    }
}
