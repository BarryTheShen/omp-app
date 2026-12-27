import QtQuick
import QtTest

// `JsonPage`: objects and lists fold by the mouse and the keys, long values are cut, a value is copied; a file that is read
// anew stays as the reader left it; a hundred thousand lines are there at once.
Item {
    id: window
    width: 420
    height: 300
    QtObject {
        id: person
        property var copied: []
        function copyText(text) { copied.push(text) }
    }
    Component {
        id: made
        JsonPage { anchors.fill: window; session: person; name: "a.json"; colours: ({ "property": "#111111", "string": "#222222", "number": "#333333" }) }
    }
    TestCase {
        name: "JsonPage"
        when: windowShown
        function init() { person.copied = [] }
        function all(item, is, found) {
            for (const child of item.children) {
                if (!child.visible) continue
                if (is(child)) found.push(child)
                all(child, is, found)
            }
            return found
        }
        function lines(page) { return all(page, (each) => each.Accessible.role === Accessible.TreeItem, []).sort((a, b) => a.y - b.y) }
        function said(page) { return lines(page).map((each) => each.Accessible.name) }
        function line(page, words) { return lines(page).find((each) => each.Accessible.name === words) ?? null }
        function shows(page, wanted) { tryVerify(() => said(page).join("\n") === wanted.join("\n"), 1000, wanted.join("\n") + "\n" + said(page).join("\n")) }
        /** What the session gives of lines `[depth, name, value, comma]`. */
        function parts(all, holders) {
            const pieces = []
            for (let at = 0; at < all.length; at += 50) pieces.push(JSON.stringify(all.slice(at, at + 50)))
            return { count: all.length, piece: 50, pieces: pieces, holders: holders }
        }
        function open(of) {
            const page = createTemporaryObject(made, window, { parts: of })
            waitForRendering(page)
            return page
        }
        readonly property var small: [[0, null, "{", false], [1, '"name"', '"A \\"b\\" <i>c</i>"', true], [1, '"of"', "[", false],
            [2, null, "1", true], [2, null, "{}", false], [1, null, "]", true], [1, '"ok"', "true", false], [0, null, "}", false]]
        readonly property var opened: ["{", '"name": "A \\"b\\" <i>c</i>",', '"of": [', "1,", "{}", "],", '"ok": true', "}"]
        readonly property var shut: ["{", '"name": "A \\"b\\" <i>c</i>",', '"of": [ 2 items ],', '"ok": true', "}"]
        function test_aPressAndTheKeysFold() {
            const page = open(parts(small, [[0, 7, 3, false], [2, 5, 2, false]]))
            shows(page, opened)
            mouseClick(line(page, '"of": ['))
            shows(page, shut)
            compare(line(page, '"of": [ 2 items ],').Accessible.description, "collapsed")
            keyClick(Qt.Key_Right)
            shows(page, opened)
            keyClick(Qt.Key_Left)
            shows(page, shut)
            mouseClick(line(page, "{"))
            shows(page, ["{ 3 keys }"])
            // What was folded in it still is.
            keyClick(Qt.Key_Space)
            shows(page, shut)
        }
        function test_aValueIsCopied() {
            const page = open(parts(small, [[0, 7, 3, false], [2, 5, 2, true]]))
            mouseClick(line(page, shut[1]))
            keySequence(StandardKey.Copy)
            // One that is folded with all it holds.
            keyClick(Qt.Key_Home)
            keySequence(StandardKey.Copy)
            compare(person.copied, ['A "b" <i>c</i>', '{\n  "name": "A \\"b\\" <i>c</i>",\n  "of": [\n    1,\n    {}\n  ],\n  "ok": true\n}'])
        }
        function test_aLongValueIsCut() {
            const page = open(parts([[0, null, '"' + "x".repeat(5000) + '"', false]], []))
            const cut = '"' + "x".repeat(299) + "\u2026 " + Number(4702).toLocaleString(Qt.locale(), "f", 0) + " more letters"
            shows(page, [cut])
            mouseClick(line(page, cut))
            shows(page, ['"' + "x".repeat(5000) + '"'])
            mouseClick(lines(page)[0], 100, 5)
            shows(page, [cut])
        }
        function test_readAnewItStaysAsItWas() {
            const page = open(parts(small, [[0, 7, 3, false], [2, 5, 2, false]]))
            mouseClick(line(page, '"of": ['))
            shows(page, shut)
            const more = small.slice(0, 7).map((each, at) => at === 6 ? [1, '"ok"', "false", true] : each)
                .concat([[1, '"new"', "[", false], [2, null, "3", false], [1, null, "]", false], [0, null, "}", false]])
            page.parts = parts(more, [[0, 10, 4, false], [2, 5, 2, false], [7, 9, 1, false]])
            shows(page, shut.slice(0, 3).concat(['"ok": false,', '"new": [', "3", "]", "}"]))
        }
        function test_aHundredThousandLines() {
            const all = [[0, null, "[", false]]
            const holders = [[0, 100001, 25000, false]]
            for (let at = 0; at < 25000; at++) {
                holders.push([all.length, all.length + 3, 2, true])
                all.push([1, null, "{", false], [2, '"id"', String(at), true], [2, '"name"', '"chat"', false], [1, null, "}", true])
            }
            all.push([0, null, "]", false])
            const of = parts(all, holders)
            const began = Date.now()
            const page = open(of)
            const ms = Date.now() - began
            tryVerify(() => lines(page).length > 8 && lines(page).length < 60)
            const folds = Date.now()
            mouseClick(lines(page)[0])
            const folding = Date.now() - folds
            tryVerify(() => lines(page).length === 1)
            const opens = Date.now()
            keyClick(Qt.Key_Right)
            const opening = Date.now() - opens
            console.log("100,000 lines: shown in " + ms + " ms, folded in " + folding + " ms, opened in " + opening + " ms")
            verify(Math.max(ms, folding, opening) < 200, ms + ", " + folding + ", " + opening + " ms")
        }
        function test_whatIsNoJsonAndNothing() {
            const unread = open({ unread: true })
            verify(all(unread, (each) => /^This text is not JSON/.test(each.text ?? ""), []).length === 1)
            const none = open(parts([], []))
            verify(all(none, (each) => each.text === "This file is empty.", []).length === 1)
        }
    }
}
