import QtQuick
import QtQuick.Controls
import QtQuick.Pdf
import QtQuick.Shapes
import app.omp.desktop
import "links.mjs" as Links
import "pdfpages.mjs" as P

// A PDF's pages one under another, as the web's PDF.js view (`PdfView.tsx`): as wide as the panel, zoomed by the buttons
// over them or two fingers; words are marked with the mouse and copied with Ctrl+C, and links work. A workbook's pages are
// its sheets, whose names the PDF's outline has (`names`).
//
// Only the pages near the view are there, each drawn by Qt PDF in pieces (`pdfpages.mjs`), on Qt's thread for pictures:
// Qt's own view (`PdfMultiPageView`) draws a page as one picture, which for one of 14,400 points is blurred, and held the
// window. Everything here that asks Qt PDF something on the window's thread waits for the piece being drawn, so sizes are
// asked for once, before any; a page's links as the pointer rests on it, its words as they are marked.
//
// A file of its own so the viewer makes it by name: an app without Qt PDF still opens, and says that the PDF can't be drawn
// here (`FileViewer.qml`).
Item {
    id: pages
    /** The kept copy's `file://` address: another version of the file is another page (`retire`). */
    required property url source
    property string name: ""
    /** A workbook: its pages are sheets, of any size. */
    property bool sheets: false
    /** What the reader had in view of the version before (`place`). */
    property var from: null
    // Over the version before, which shows till this one is drawn.
    opacity: from === null || there || failed ? 1 : 0
    /** Qt PDF could not read it. */
    readonly property bool failed: pdf.status === PdfDocument.Error
    /** What is in view is drawn. */
    property bool there: false
    /** A workbook's sheets, `{name, page}` each, and the one in view. */
    property var names: []
    property int sheet: 0

    property real zoom: P.MIN_ZOOM
    readonly property real most: P.maxZoom(sizes, view.width, sheets)
    property var sizes: []
    property var layout: P.layOut([], 1, 1, false)
    /** The layout the pages are drawn for: a while after the last change, till then they are drawn larger or smaller. */
    property var drawn: layout
    readonly property int count: sizes.length
    property bool laid: false

    PdfDocument {
        id: pdf
        onStatusChanged: if (pdf.status === PdfDocument.Ready) pages.read()
    }
    PdfBookmarkModel { id: outline }
    // Read once its handlers are there.
    Component.onCompleted: pdf.source = source

    function read() {
        const all = []
        for (let page = 0; page < pdf.pageCount; page++) {
            const size = pdf.pagePointSize(page)
            all.push({ width: Math.max(1, size.width), height: Math.max(1, size.height) })
        }
        if (sheets) {
            outline.document = pdf
            const found = []
            for (let row = 0; row < outline.rowCount(); row++) {
                const at = outline.index(row, 0)
                const page = outline.data(at, PdfBookmarkModel.Page)
                if (page >= 0 && page < all.length) found.push({ name: outline.data(at, PdfBookmarkModel.Title), page: page })
            }
            names = found
        }
        sizes = all
        begin()
    }
    /** Lays them out for the first time, once there is room to. */
    function begin() {
        if (count === 0 || view.width <= 0) return
        laid = true
        if (from !== null) zoom = Math.min(most, from.zoom)
        layout = P.layOut(sizes, view.width, zoom, sheets)
        drawn = layout
        if (from !== null) {
            view.contentX = held(from.x, view.contentWidth - view.width)
            view.contentY = held(from.y, view.contentHeight - view.height)
            sheet = Math.max(0, names.findIndex((one) => one.name === from.sheet))
        }
        sync(false)
    }
    function takeKeys() {
        view.clicked = true
        view.forceActiveFocus()
    }
    /** Where the reader is, for the file's next version (`from`). */
    function place() {
        return !laid && from !== null ? from
            : { zoom: zoom, x: view.contentX, y: view.contentY, sheet: names.length > sheet ? names[sheet].name : "" }
    }

    function held(at, most) { return Math.max(0, Math.min(at, most)) }
    /** Lays the pages out anew; what is at `x`, `y` of the view stays there. */
    function lay(x, y) {
        if (view.width <= 0) return
        dropMarked()
        const at = P.placeAt(layout, view.contentX + x, view.contentY + y)
        layout = P.layOut(sizes, view.width, zoom, sheets)
        const now = P.pointOf(layout, at)
        view.contentX = held(now.x - x, view.contentWidth - view.width)
        view.contentY = held(now.y - y, view.contentHeight - view.height)
        sync(true)
        redraw.restart()
    }
    function zoomTo(next, x, y) {
        const to = Math.max(P.MIN_ZOOM, Math.min(most, next))
        if (to === zoom) return
        zoom = to
        lay(x, y)
    }
    function goTo(y) { view.contentY = held(y, view.contentHeight - view.height) }
    function goToSheet(at) {
        sheet = at
        goTo(layout.tops[names[at].page] - P.ABOVE)
    }
    Timer {
        id: redraw
        interval: 200
        onTriggered: pages.drawn = pages.layout
    }

    // The pages near the view, first to last: one that stays keeps what is drawn of it.
    ListModel { id: near }
    /** `moved`: other pages may stand at the view's head than did; the sheet marked goes by them then (`sheetAt`). */
    function sync(moved) {
        if (!laid) return
        const [first, last] = P.pagesBetween(layout, view.contentY - P.AHEAD, view.contentY + view.height + P.AHEAD)
        while (near.count > 0 && (near.get(0).page < first || near.get(0).page > last)) near.remove(0)
        while (near.count > 0 && near.get(near.count - 1).page > last) near.remove(near.count - 1)
        if (near.count === 0 && first <= last) near.append({ page: first })
        while (near.count > 0 && near.get(0).page > first) near.insert(0, { page: near.get(0).page - 1 })
        while (near.count > 0 && near.get(near.count - 1).page < last) near.append({ page: near.get(near.count - 1).page + 1 })
        if (names.length > 0) sheet = P.sheetAt(names, layout, view.contentY, view.height, sheet, moved)
    }

    // The words marked, on one page: null for none.
    property var marked: null
    function dropMarked() {
        if (marked !== null) marked.clear()
        marked = null
    }

    // Closed while Qt draws a piece of it, the document would be gone under Qt's hands, and the app with it. It is put away
    // at once, and goes when one more piece is drawn: Qt draws one after another, so nothing is at work on it then.
    function retire() {
        visible = false
        near.clear()
        if (pdf.status !== PdfDocument.Ready) destroy()
        else last.active = true
    }
    Loader {
        id: last
        active: false
        sourceComponent: PdfPageImage {
            document: pdf
            // Of a size of its own each time: one that Qt still has it does not draw.
            sourceSize: Qt.size(2 + Math.floor(Math.random() * 60), 2 + Math.floor(Math.random() * 60))
            onStatusChanged: if (status === Image.Ready || status === Image.Error) pages.destroy()
        }
    }

    Flickable {
        id: view
        anchors.fill: parent
        clip: true
        contentWidth: Math.max(width, pages.layout.width)
        contentHeight: Math.max(height, pages.layout.height)
        boundsBehavior: Flickable.StopAtBounds
        // The mouse marks words; fingers move the pages.
        acceptedButtons: Qt.NoButton
        activeFocusOnTab: true
        Accessible.role: Accessible.Document
        Accessible.name: pages.name
        ScrollBar.vertical: AppScrollBar {}
        ScrollBar.horizontal: AppScrollBar {}
        SmoothScroll {}
        onContentYChanged: pages.sync(true)
        onHeightChanged: pages.sync(false)
        onWidthChanged: pages.laid ? pages.lay(0, 0) : pages.begin()
        /** The mouse gave it the keys: no line round it then. */
        property bool clicked: false
        onActiveFocusChanged: if (!activeFocus) clicked = false
        Keys.onPressed: (event) => {
            const page = height * 0.9
            const by = event.key === Qt.Key_Down ? 40 : event.key === Qt.Key_Up ? -40
                : event.key === Qt.Key_PageDown ? page : event.key === Qt.Key_PageUp ? -page
                : event.key === Qt.Key_Home ? -contentHeight : event.key === Qt.Key_End ? contentHeight : 0
            if (by !== 0) pages.goTo(contentY + by)
            else if (event.matches(StandardKey.Copy) && pages.marked !== null) pages.marked.copyToClipboard()
            else return
            event.accepted = true
        }

        Repeater {
            model: near
            delegate: Rectangle {
                id: leaf
                required property int page
                x: pages.layout.left
                y: pages.layout.tops[page]
                width: pages.layout.widths[page]
                height: pages.layout.heights[page]
                color: "white"
                Accessible.role: Accessible.Graphic
                Accessible.name: "Page " + (page + 1) + " of " + pages.count
                /** How wide it is drawn, in pixels of the screen, and how high. */
                readonly property int wide: Math.round(pages.drawn.widths[page] * Screen.devicePixelRatio)
                readonly property int high: Math.max(1, Math.round((wide * pages.sizes[page].height) / pages.sizes[page].width))
                /** The pixels of the window for each of the page's points. */
                readonly property real points: width / pages.sizes[page].width

                Rectangle { z: -1; anchors.fill: parent; anchors.margins: -1; color: "transparent"; border.color: Theme.l2 }

                // Drawn for another width it goes on standing there, larger or smaller, until the new is drawn over it.
                property bool second: false
                onWideChanged: take()
                Component.onCompleted: take()
                function take() {
                    const newest = second ? two : one
                    if (newest.wide === wide) return
                    if (newest.wide === 0 || newest.coming > 0) newest.draw(wide, high)
                    else {
                        second = !second
                        const over = second ? two : one
                        over.draw(wide, high)
                    }
                    settles.restart()
                }
                // Once all that changes now has: a page that goes meanwhile takes it along.
                Timer { id: settles; interval: 0; onTriggered: leaf.settle() }
                function look() { settles.restart() }
                function settle() {
                    const [newest, before] = second ? [two, one] : [one, two]
                    if (newest.wide === 0 || newest.coming > 0) return
                    before.draw(0, 0)
                    pages.there = true
                }
                Drawn { id: one; z: leaf.second ? 0 : 1; page: leaf }
                Drawn { id: two; z: leaf.second ? 1 : 0; page: leaf }

                HoverHandler {
                    id: over
                    acceptedDevices: Theme.pointers
                    onHoveredChanged: if (hovered && !links.active) rests.restart()
                    onPointChanged: if (!links.active) rests.restart()
                }
                Timer {
                    id: rests
                    interval: 150
                    onTriggered: links.active = links.active || (over.hovered && !Motion.scrolling)
                }
                TapHandler {
                    onTapped: {
                        pages.dropMarked()
                        pages.takeKeys()
                    }
                }

                // The words from where the mouse went down to where it is.
                DragHandler {
                    id: drag
                    target: null
                    acceptedDevices: PointerDevice.Mouse | PointerDevice.Stylus
                    onActiveChanged: {
                        if (!active) {
                            words.item.end()
                            return
                        }
                        pages.dropMarked()
                        pages.takeKeys()
                        words.active = true
                        pages.marked = words.item
                        words.item.from = centroid.pressPosition
                        words.item.reach(centroid.position.x, centroid.position.y)
                    }
                }
                // Each step reads the page's words anew: no more often than this.
                Timer {
                    id: follow
                    interval: 50
                    repeat: true
                    running: drag.active
                    onTriggered: words.item.reach(drag.centroid.position.x, drag.centroid.position.y)
                }
                Loader {
                    id: words
                    z: 2
                    active: false
                    sourceComponent: PdfSelection {
                        id: selection
                        width: leaf.width
                        height: leaf.height
                        document: pdf
                        page: leaf.page
                        renderScale: leaf.points
                        /** The last place with words up to it, and their shapes: beside the words, where Qt finds none,
                         *  what is marked stays. */
                        property point last
                        property var shapes: []
                        function reach(x, y) {
                            to = Qt.point(x, y)
                            if (text === "") return
                            last = Qt.point(x, y)
                            shapes = geometry
                        }
                        function end() { if (text === "") to = last }
                        Component.onDestruction: if (pages.marked === selection) pages.marked = null
                        Shape {
                            anchors.fill: parent
                            ShapePath {
                                strokeWidth: -1
                                fillColor: Theme.faded(Theme.accentFill, 0.35)
                                scale: Qt.size(leaf.points, leaf.points)
                                PathMultiline { paths: selection.shapes }
                            }
                        }
                    }
                }
                Loader {
                    id: links
                    z: 3
                    active: false
                    sourceComponent: Item {
                        Repeater {
                            model: PdfLinkModel { document: pdf; page: leaf.page }
                            delegate: Item {
                                id: link
                                required property rect rectangle
                                required property url url
                                required property int page
                                required property point location
                                /** Its address, as far as the system may open it; "" for a place in the file. */
                                readonly property string address: page >= 0 ? "" : Links.outside(url)
                                x: rectangle.x * leaf.points
                                y: rectangle.y * leaf.points
                                width: rectangle.width * leaf.points
                                height: rectangle.height * leaf.points
                                visible: page >= 0 || address !== ""
                                Accessible.role: Accessible.Link
                                Accessible.name: page >= 0 ? "Page " + (page + 1) : address
                                HoverHandler { cursorShape: Qt.PointingHandCursor }
                                TapHandler {
                                    onTapped: {
                                        if (link.address !== "") Qt.openUrlExternally(link.address)
                                        else pages.goTo(pages.layout.tops[link.page] - P.ABOVE
                                            + Math.max(0, link.location.y) * pages.layout.widths[link.page] / pages.sizes[link.page].width)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    PinchHandler {
        id: pinch
        target: null
        rotationAxis.enabled: false
        property real began: 1
        onActiveChanged: if (active) began = pages.zoom
        onActiveScaleChanged: if (active) pages.zoomTo(began * activeScale, centroid.position.x, centroid.position.y)
    }
    Rectangle {
        anchors.fill: parent
        visible: view.activeFocus && !view.clicked
        color: "transparent"
        border.color: Theme.accent
    }

    Rectangle {
        x: 8
        y: 8
        visible: pages.count > 0
        width: zooms.width + 6
        height: zooms.height + 6
        radius: Theme.radius(8)
        color: Theme.over(Theme.panel, Theme.l1)
        border.color: Theme.l2
        Accessible.role: Accessible.ToolBar
        Accessible.name: "Zoom"
        // What is under it takes no press meant for it.
        TapHandler {}
        Row {
            id: zooms
            x: 3
            y: 3
            spacing: 2
            PanelButton {
                shape: "minus"
                tip: "Zoom out"
                enabled: pages.zoom > P.MIN_ZOOM
                onClicked: pages.zoomTo(pages.zoom / P.ZOOM_STEP, view.width / 2, view.height / 2)
            }
            PanelButton {
                readonly property string now: Math.round(pages.zoom * 100) + "%"
                shape: "move-horizontal"
                text: now
                tip: "Fit to width (now " + now + ")"
                enabled: pages.zoom !== P.MIN_ZOOM
                onClicked: pages.zoomTo(P.MIN_ZOOM, view.width / 2, view.height / 2)
            }
            PanelButton {
                shape: "plus"
                tip: "Zoom in"
                enabled: pages.zoom < pages.most
                onClicked: pages.zoomTo(pages.zoom * P.ZOOM_STEP, view.width / 2, view.height / 2)
            }
        }
    }

    /** One page drawn `wide` by `high` of the screen's pixels, in the pieces that are near the view. */
    component Drawn: Item {
        id: drawing
        required property Item page
        property int wide: 0
        property int high: 0
        /** The pieces that are not here yet. */
        property int coming: 0
        anchors.fill: parent
        readonly property var grid: P.gridOf(wide, high)
        readonly property var down: P.piecesBetween(grid.rows, page.y, page.height, view.contentY - P.AHEAD, view.contentY + view.height + P.AHEAD)
        readonly property var across: P.piecesBetween(grid.columns, page.x, page.width, view.contentX - P.AHEAD, view.contentX + view.width + P.AHEAD)
        readonly property int fromRow: down[0]
        readonly property int toRow: down[1]
        readonly property int fromColumn: across[0]
        readonly property int toColumn: across[1]
        onComingChanged: if (coming === 0) page.look()
        function draw(width, height) {
            // None in between, which would be drawn in a size that is neither.
            pieces.model = 0
            wide = width
            high = height
            pieces.model = grid.rows * grid.columns
        }
        Repeater {
            id: pieces
            model: 0
            delegate: Loader {
                id: place
                required property int index
                readonly property int column: index % drawing.grid.columns
                readonly property int row: Math.floor(index / drawing.grid.columns)
                readonly property var part: P.piece(drawing.wide, drawing.high, index)
                x: part.x / drawing.wide * drawing.width
                y: part.y / drawing.high * drawing.height
                width: part.width / drawing.wide * drawing.width
                height: part.height / drawing.high * drawing.height
                active: row >= drawing.fromRow && row <= drawing.toRow && column >= drawing.fromColumn && column <= drawing.toColumn
                sourceComponent: PdfPageImage {
                    id: image
                    readonly property bool comes: status === Image.Loading
                    property bool told: false
                    function tell(coming) {
                        if (coming === told) return
                        told = coming
                        drawing.coming += coming ? 1 : -1
                    }
                    document: pdf
                    currentFrame: drawing.page.page
                    sourceSize: Qt.size(place.part.wholeWidth, place.part.wholeHeight)
                    sourceClipRect: Qt.rect(place.part.x, place.part.y, place.part.width, place.part.height)
                    asynchronous: true
                    onComesChanged: tell(comes)
                    Component.onCompleted: tell(comes)
                    Component.onDestruction: tell(false)
                }
            }
        }
    }
}
