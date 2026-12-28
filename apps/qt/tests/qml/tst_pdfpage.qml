import QtQuick
import QtQuick.Pdf
import QtTest
import "pdfpages.mjs" as P

// `PdfPage`: a PDF's pages, drawn in pieces near the view, and a workbook's sheets by name.
Item {
    id: window
    width: 640
    height: 480
    Component { id: made; PdfPage { anchors.fill: window } }

    TestCase {
        id: test
        name: "PdfPage"
        when: windowShown

        function open(file, more) {
            const page = made.createObject(window, Object.assign({ source: Qt.resolvedUrl("pdfs/" + file), name: file }, more || {}))
            tryVerify(() => page.there || page.failed, 5000)
            return page
        }
        /** Every item under `item` for which `is` holds. */
        function all(item, is) {
            const found = []
            for (const child of item.children) {
                if (is(child)) found.push(child)
                for (const under of all(child, is)) found.push(under)
            }
            return found
        }
        function named(item, name) { return all(item, (each) => each.Accessible.name === name)[0] }
        function flick(page) { return all(page, (each) => each.contentY !== undefined && each.boundsBehavior !== undefined)[0] }
        function leaves(page) { return all(page, (each) => /^Page \d+ of/.test(each.Accessible.name)) }
        /** What is drawn is of the last size, and all of it is there. */
        function drawnAll(page) {
            tryVerify(() => all(page, (each) => each.sourceClipRect !== undefined && each.status === Image.Loading).length === 0
                && page.drawn === page.layout, 5000)
            wait(50)
        }

        function test_onlyThePagesNearTheViewAreThere() {
            const page = open("letters.pdf")
            compare(page.count, 40)
            compare(page.layout.widths[0], 640 - 2 * page.layout.left)
            verify(leaves(page).length < 8, leaves(page).length)
            verify(named(page, "Page 1 of 40"))
            const view = flick(page)
            view.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_End)
            tryVerify(() => named(page, "Page 40 of 40") !== undefined)
            verify(named(page, "Page 1 of 40") === undefined)
            verify(leaves(page).length < 8)
            keyClick(Qt.Key_Home)
            compare(view.contentY, 0)
            keyClick(Qt.Key_PageDown)
            verify(view.contentY > 300)
            page.retire()
        }

        // Deep in a page of 14,400 points a black bar is where it belongs: Qt draws a piece a little too small.
        function test_aLongSheetIsDrawnWhereItBelongs() {
            const page = open("sheets.pdf", { sheets: true })
            const view = flick(page)
            page.goToSheet(1)
            const points = page.layout.widths[1] / 600
            for (const bar of [1, 7, 13]) {
                const top = page.layout.tops[1] + bar * 1000 * points
                view.contentY = top - 200
                drawnAll(page)
                const picture = grabImage(view)
                const dark = (y) => picture.red(320, y) < 100
                verify(!dark(196) && dark(204), "the top of bar " + bar)
                const foot = 200 + Math.round(100 * points)
                verify(dark(foot - 4) && !dark(foot + 4), "the foot of bar " + bar)
            }
            // Never as one picture of the whole page.
            for (const piece of all(page, (each) => each.sourceClipRect !== undefined))
                verify(piece.sourceClipRect.width <= 2048 && piece.sourceClipRect.height <= 1024)
            page.retire()
        }

        function test_aWorkbooksSheetsHaveNames() {
            const page = open("sheets.pdf", { sheets: true })
            compare(page.names.length, 12)
            compare(page.names[1].name, "\u6570\u636e")
            compare(page.names[2].name, "<b>Rent</b>")
            compare(page.sheet, 0)
            page.goToSheet(5)
            compare(page.sheet, 5)
            const view = flick(page)
            view.contentY = page.layout.tops[1] + 3000
            compare(page.sheet, 1)
            // The last one is chosen though it cannot come to the top.
            page.goToSheet(11)
            compare(page.sheet, 11)
            // Also in the file's next version, and as "Updated" over it takes a line of its room, before it comes or after.
            page.anchors.topMargin = 20
            const next = open("sheets.pdf", { sheets: true, from: page.place() })
            compare(next.names[next.sheet].name, page.names[11].name)
            next.anchors.topMargin = 20
            compare(next.names[next.sheet].name, page.names[11].name)
            next.retire()
            page.retire()
            compare(open("letters.pdf").names.length, 0)
        }

        function test_zoomKeepsWhatIsInTheMiddle() {
            const page = open("letters.pdf")
            const view = flick(page)
            view.contentY = page.layout.tops[4] + 300
            const before = P.placeAt(page.layout, view.contentX + 320, view.contentY + 240)
            verify(!named(page, "Zoom out").enabled)
            mouseClick(named(page, "Zoom in"))
            verify(page.zoom > 1)
            const after = P.placeAt(page.layout, view.contentX + 320, view.contentY + 240)
            compare(after.page, before.page)
            fuzzyCompare(after.down, before.down, 0.002)
            verify(view.contentWidth > 640)
            drawnAll(page)
            mouseClick(named(page, "Fit to width (now " + Math.round(page.zoom * 100) + "%)"))
            compare(page.zoom, 1)
            compare(view.contentX, 0)
            page.retire()
        }

        function test_anotherVersionKeepsThePlace() {
            const first = open("letters.pdf")
            first.zoomTo(1.5, 0, 0)
            flick(first).contentY = first.layout.tops[9] + 40
            const place = first.place()
            const next = made.createObject(window, { source: Qt.resolvedUrl("pdfs/letters.pdf") + "?2", name: "letters.pdf", from: place })
            const again = made.createObject(window, { source: Qt.resolvedUrl("pdfs/letters.pdf"), name: "letters.pdf", from: place })
            compare(again.opacity, 0)
            tryCompare(again, "there", true)
            compare(again.opacity, 1)
            compare(again.place().zoom, place.zoom)
            fuzzyCompare(again.place().y, place.y, 1)
            for (const each of [first, next, again]) each.retire()
        }

        function test_wordsAreMarkedAndCopied() {
            const page = open("letters.pdf")
            const points = page.layout.widths[0] / 612
            const at = (x, fromFoot) => leaves(page)[0].mapToItem(window, x * points, (792 - fromFoot) * points)
            const [from, to] = [at(70, 645), at(400, 645)]
            const view = flick(page)
            mousePress(window, from.x, from.y)
            for (let step = 1; step <= 10; step++) mouseMove(window, from.x + step * 10, from.y, 20, Qt.LeftButton)
            // The last letter before the end of the page's text is Qt's to leave out.
            mouseMove(window, at(215, 645).x, from.y, 0, Qt.LeftButton)
            tryCompare(page.marked, "text", "Words to mark on page")
            // Past the end of the line there are no words: those marked stay.
            mouseMove(window, to.x, to.y, 100, Qt.LeftButton)
            mouseRelease(window, to.x, to.y)
            verify(view.contentY === 0)
            verify(page.marked !== null)
            compare(page.marked.text.trim(), "Words to mark on page")
            mouseClick(window, 600, 300)
            compare(page.marked, null)
            page.retire()
        }

        function test_aLinkInTheFileGoesToItsPageAndOnlyAWebAddressOpens() {
            const page = open("letters.pdf")
            const points = page.layout.widths[0] / 612
            const leaf = leaves(page)[0]
            mouseMove(leaf, 300 * points, 100)
            tryVerify(() => named(page, "Page 30") !== undefined, 2000)
            verify(named(page, "https://example.com/").visible)
            compare(all(page, (each) => each.Accessible.role === Accessible.Link && each.visible).length, 2)
            const view = flick(page)
            view.contentY = 100
            mouseClick(named(page, "Page 30"))
            fuzzyCompare(view.contentY, page.layout.tops[29] - P.ABOVE, 2)
            page.retire()
        }

        function test_whatIsNoPdfIsSaid() {
            const page = open("../tst_pdfpage.qml")
            verify(page.failed)
            page.retire()
        }

        // Its document goes only once Qt is through with it: an app that lets it go sooner now and then dies.
        function test_closedWhileItIsDrawn() {
            for (let round = 0; round < 60; round++) {
                const page = made.createObject(window, { source: Qt.resolvedUrl("pdfs/" + (round % 2 ? "sheets" : "letters") + ".pdf"), sheets: round % 2 === 1 })
                wait(round % 12)
                if (page.count > 0) flick(page).contentY = 900 * (round % 7)
                wait(round % 5)
                page.retire()
            }
            tryVerify(() => all(window, (each) => each.retire !== undefined).length === 0, 10000)
        }
        function cleanup() {
            for (const page of all(window, (each) => each.retire !== undefined && each.visible)) page.retire()
        }
    }
}
