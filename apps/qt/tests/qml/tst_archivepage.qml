import QtQuick
import QtTest

// `ArchivePage`: folders open and close by the mouse and the keys; ten thousand names are there at once.
Item {
    id: window
    width: 420
    height: 300
    Component { id: made; ArchivePage { anchors.fill: window; name: "a.zip" } }
    TestCase {
        name: "ArchivePage"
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
        function names(page) {
            return all(page, (each) => each.Accessible.role === Accessible.TreeItem, []).sort((a, b) => a.y - b.y).map((each) => each.Accessible.name)
        }
        function shows(page, wanted) { tryVerify(() => String(names(page)) === String(wanted), 1000, String(wanted)) }
        function open(parts) {
            const page = createTemporaryObject(made, window, { parts: Object.assign({ open: [], files: 3, names: 5, unpacked: 7, more: false }, parts) })
            waitForRendering(page)
            return page
        }
        readonly property var rows: [["top", 7, 0, 0, true], ["sub", 4, 0, 1, true], ["x", 4, 0, 2, false], ["y", 3, 1700000000000, 1, false], ["z", 0, 0, 0, false]]
        function test_foldersOpenAndClose() {
            const page = open({ rows: rows, open: [0] })
            shows(page, ["top", "sub", "y", "z"])
            mouseClick(named(page, "sub"))
            shows(page, ["top", "sub", "x", "y", "z"])
            compare(named(page, "sub").Accessible.description, "expanded")
            mouseClick(named(page, "top"))
            shows(page, ["top", "z"])
            // What was open in it still is.
            keyClick(Qt.Key_Right)
            shows(page, ["top", "sub", "x", "y", "z"])
            keyClick(Qt.Key_Down)
            keyClick(Qt.Key_Left)
            shows(page, ["top", "sub", "y", "z"])
            keyClick(Qt.Key_Space)
            tryVerify(() => names(page).length === 5)
            verify(all(page, (each) => each.text === "3 files, 7 B unpacked.", []).length === 1)
        }
        function test_tenThousandNames() {
            const many = [["top", 1, 0, 0, true]]
            for (let at = 1; at < 10000; at++) many.push(["name " + at, at, 0, 1, false])
            const page = open({ rows: many, names: 10000, more: true })
            shows(page, ["top"])
            const began = Date.now()
            mouseClick(named(page, "top"))
            const ms = Date.now() - began
            verify(ms < 200, ms + " ms")
            tryVerify(() => names(page).length > 8 && names(page).length < 60)
            verify(all(page, (each) => /^The first 10.?000 names; there are more\.$/.test(each.text ?? ""), []).length === 1)
        }
        function test_anEmptyOne() {
            const page = open({ rows: [], files: 0, names: 0, unpacked: 0 })
            verify(all(page, (each) => each.text === "This archive is empty.", []).length === 1)
        }
    }
}
