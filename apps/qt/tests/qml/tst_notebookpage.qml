import QtQuick
import QtTest

// `NotebookPage`: cells with their outputs, pictures at their size, long outputs in a box of their own, and what is not run.
Item {
    id: window
    width: 420
    height: 400
    Component { id: made; NotebookPage { anchors.fill: window; session: null; name: "n.ipynb" } }
    TestCase {
        name: "NotebookPage"
        when: windowShown
        function all(item, is, found) {
            for (const child of item.children) {
                if (!child.visible) continue
                if (is(child)) found.push(child)
                all(child, is, found)
            }
            return found
        }
        function says(page, words) { return all(page, (each) => each.text === words, [])[0] ?? null }
        function open(cells, pictures) {
            return createTemporaryObject(made, window, { parts: { cells: cells.map((cell) => JSON.stringify(cell)), pictures: pictures ?? [] } })
        }
        function test_itsCells() {
            const page = open([
                { kind: "markdown", parts: [{ kind: "markdown", text: "# One" }, { kind: "picture", at: 0, alt: "a plot" }] },
                { kind: "code", run: 3, source: "```python\n1 + 1\n```", parts: [{ kind: "text", text: "2", more: 0 }, { kind: "error", text: "ValueError", more: 0 }] },
                { kind: "code", run: null, source: "", parts: [{ kind: "program" }] },
                { kind: "raw", parts: [{ kind: "text", text: "as it is", more: 1234 }] }], [[String(Qt.resolvedUrl("none.png")), 200, 100]])
            tryVerify(() => says(page, "```python\n1 + 1\n```") !== null)
            verify(says(page, "# One") !== null && says(page, "[3]") !== null && says(page, "2") !== null)
            compare(says(page, "[ ]"), null)
            const picture = all(page, (each) => each.Accessible.name === "a plot", [])[0]
            compare([picture.width, picture.height], [200, 100])
            verify(says(page, "ValueError").parent.parent.parent.failed)
            tryVerify(() => says(page, "This output is made by a program, and nothing of a notebook runs here.") !== null)
            tryVerify(() => all(page, (each) => /^as it is\n\u2026 1.?234 more letters$/.test(each.text ?? ""), []).length === 1)
        }
        function test_aLongOutputHasABoxOfItsOwn() {
            const lines = Array.from({ length: 500 }, (_, at) => "line " + at).join("\n")
            const page = open([{ kind: "code", run: 1, source: "", parts: [{ kind: "text", text: lines, more: 0 }] }])
            tryVerify(() => says(page, lines) !== null)
            compare(says(page, lines).parent.parent.parent.height, 384)
        }
        function test_aPressGivesItTheKeys() {
            const page = open(Array.from({ length: 40 }, (_, at) => ({ kind: "raw", parts: [{ kind: "text", text: "cell " + at, more: 0 }] })))
            tryVerify(() => says(page, "cell 0") !== null)
            const list = all(page, (each) => each.Accessible.name === "n.ipynb as a notebook", [])[0]
            mouseClick(says(page, "cell 0"))
            keyClick(Qt.Key_PageDown)
            tryVerify(() => list.contentY > 200)
        }
        function test_whatIsNone() {
            const page = createTemporaryObject(made, window, { parts: { unread: true } })
            verify(says(page, "This is not a notebook the app can read. Source shows what is in the file.") !== null)
            verify(says(open([]), "This notebook is empty.") !== null)
        }
    }
}
