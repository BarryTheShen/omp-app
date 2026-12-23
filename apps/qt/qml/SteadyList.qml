import QtQuick
import QtQuick.Controls

// A list whose entries may be of any height and are never guessed at. What the view shows is built first, a part in each
// turn of the event loop; the entries after and before it follow one at a time between frames, and each stays once built.
// What the reader looks at keeps its place while entries come, grow or go above it, and a view at the end stays there.
//
// ListView guesses the height of what it has not built. In a thread (tables, questions with their answers: 40 px to
// 2,000) its guess, the height it made of it and the place the view was put chased one another: an empty thread, or a
// window that stood still for good, and for 12 s once more entries were built around the view (the owner's desktop app,
// 2026-12-20 and 2026-12-23).
//
// Its rows are `SteadyRow`s, made by `delegate` for each row of `model`; `header` and `footer` scroll with them.
Flickable {
    id: list
    property alias model: rows.model
    property alias delegate: rows.delegate
    property alias header: head.sourceComponent
    property alias footer: foot.sourceComponent
    readonly property alias count: rows.count
    property real spacing: 12
    /** The view stays at the end as the list grows. */
    property bool atEnd: true
    // The rows built, or being built: from `first` up to, and without, `last`.
    property int first: 0
    property int last: 0
    /** Rows are built as they are wanted, not between frames. */
    property bool atOnce: false
    property bool placed: false
    // The row at the view's top, and how far of it is above: it stays there.
    property Item anchor: null
    property real past: 0
    property bool building: false
    property bool holding: false
    /** What the view shows is still being built: how tall the entries built for it are together. */
    property bool filling: false
    property real tall: 0
    // The entry it was opened on.
    property int start: 0
    property int counted: 0

    clip: true
    boundsBehavior: Flickable.StopAtBounds
    contentHeight: column.height
    ScrollBar.vertical: AppScrollBar { id: bar; onPressedChanged: list.atEnd = !pressed && list.atYEnd }

    Column {
        id: column
        width: list.width
        // Out of sight until the entries under it are in: they come from the end up, and would push it up with each.
        Loader { id: head; width: parent.width; opacity: list.filling && list.atEnd ? 0 : 1 }
        Column {
            id: body
            width: parent.width
            spacing: list.spacing
            Repeater { id: rows; onItemRemoved: Qt.callLater(list.hold) }
            onPositioningComplete: list.hold()
        }
        Loader { id: foot; width: parent.width }
        onPositioningComplete: list.hold()
    }

    /** Shows a list of new rows: from row `index` on, or its end when that is none. */
    function show(index) {
        // Made in a part of the window that is still being put together, a little at a time: its rows come with it.
        if (count > 0 && rows.itemAt(count - 1) === null) {
            later.index = index
            later.restart()
            return
        }
        later.stop()
        placed = true
        counted = count
        atEnd = index < 0 || index >= count
        // In this order: none is wanted in between. A few entries may have room in the view, which they then fill from its
        // top; more are built from the end up.
        start = index
        first = !atEnd ? index : count > 6 ? count : 0
        last = first
        anchor = null
        past = 0
        tall = 0
        fill()
    }
    // The next entries of what the view shows, for 40 ms: all of them at once held the window still for up to 0.3 s.
    function fill() {
        if (!placed) return
        const began = Date.now()
        atOnce = true
        do {
            const row = last < count ? last : first - 1
            if (row < 0) break
            if (last < count) last += 1
            else first -= 1
            tall += rows.itemAt(row).height + spacing
        } while (tall < height && Date.now() - began < 40)
        atOnce = false
        filling = tall < height && (last < count || first > 0)
        if (!atEnd && anchor === null) anchor = rows.itemAt(start)
        body.forceLayout()
        column.forceLayout()
        // From the end up, what is in stands at the foot of the view.
        topMargin = filling && atEnd && last === count ? Math.max(0, height - contentHeight) : 0
        hold()
        if (filling) more.start()
        else Qt.callLater(grow)
    }
    Timer { id: more; interval: 1; onTriggered: list.fill() }
    Timer {
        id: later
        property int index: -1
        interval: 16
        onTriggered: list.show(index)
    }
    /** Lets the rows go, for others in their place. */
    function clear() {
        later.stop()
        more.stop()
        placed = false
        filling = false
        building = false
        anchor = null
        last = 0
        first = 0
    }
    /** Puts the view's top at `y`. */
    function go(y) {
        atEnd = false
        put(Math.min(most(), Math.max(0, y)))
        take()
    }
    function toEnd() {
        atEnd = true
        hold()
    }

    function most() { return Math.max(-topMargin, contentHeight - height) }
    function put(y) {
        if (y === contentY) return
        holding = true
        contentY = y
        holding = false
    }
    // The rows above the view changed, or the view did: what it showed is where it was.
    function hold() {
        if (!placed) return
        if (atEnd) put(most())
        else if (anchor !== null) put(Math.min(most(), Math.max(0, body.y + anchor.y + past)))
    }
    // The reader moved the view.
    function take() {
        const y = contentY - body.y
        const row = body.childAt(1, y) ?? body.childAt(1, y + spacing)
        anchor = row
        past = row === null ? 0 : y - row.y
    }
    onContentYChanged: if (!holding && (smooth.moves || movingVertically || bar.pressed)) take()
    onHeightChanged: hold()
    onMovementEnded: atEnd = atYEnd
    onDraggingVerticallyChanged: if (draggingVertically) atEnd = false

    // One more row, on the side where fewer are built; none far from the view while the reader scrolls.
    function grow() {
        while (placed && !filling && !building) {
            const after = last < count ? contentHeight - contentY - height : Infinity
            const before = first > 0 ? contentY : Infinity
            const near = Math.min(after, before)
            if (near === Infinity || (Motion.scrolling && near > height)) return
            const row = after <= before ? last++ : --first
            building = rows.itemAt(row).status !== Loader.Ready
        }
    }
    function rowBuilt() {
        building = false
        if (!atOnce) Qt.callLater(grow)
    }
    Connections {
        target: Motion
        function onScrollingChanged() { if (!Motion.scrolling) list.grow() }
    }
    // A new last row under one that is built: at once, as it is what the reader waits for.
    onCountChanged: {
        const wasWhole = last === counted
        counted = count
        if (!placed || !wasWhole || last >= count) return
        atOnce = true
        last = count
        atOnce = false
        Qt.callLater(grow)
    }

    SmoothScroll {
        id: smooth
        parent: list
        anchors.fill: parent
        z: 10
        flickable: list
        onMoved: (up) => { if (up) list.atEnd = false }
        onSettled: list.atEnd = list.atYEnd
    }
}
