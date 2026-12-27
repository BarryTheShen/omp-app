import QtQuick
import QtQuick.Controls
import app.omp.desktop

// A list whose entries may be of any height and are never guessed at. What the view shows is built first, in parts of 40 ms
// (`Pace`), however long one entry takes; the entries after and before it follow one at a time between frames, and each stays
// once built. What the reader looks at keeps its place while entries come, grow or go above it, and a view at the end stays
// there, as one at its start does.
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
    /** The room at each side of the rows. */
    property real sides: 0
    /** The room over the row it is opened on. */
    property real lead: 0
    /** The view stays at the end as the list grows. */
    property bool atEnd: true
    property bool atStart: false
    // The rows built, or being built: from `first` up to, and without, `last`.
    property int first: 0
    property int last: 0
    property bool placed: false
    // The row at the view's top, and how far of it is above: it stays there.
    property Item anchor: null
    property real past: 0
    property bool building: false
    property bool holding: false
    /** What the view shows is still being built: how tall the entries built for it are together. */
    property bool filling: false
    property real tall: 0
    // The row that is waited for, and the rows wanted now: those before this one.
    property Item making: null
    property int wanted: 0
    // The entry it was opened on.
    property int start: 0
    property int counted: 0

    /** The reader moved the view. */
    signal moved()

    clip: true
    boundsBehavior: Flickable.StopAtBounds
    contentHeight: column.height
    ScrollBar.vertical: AppScrollBar { id: bar; onPressedChanged: {
        list.atEnd = !pressed && list.atYEnd
        if (pressed) list.moved()
    } }

    Column {
        id: column
        x: list.sides
        width: list.width - 2 * list.sides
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

    /** Shows a list of new rows: from row `index` on, `under` px under the view's top, or its end when that is none. */
    function show(index, under) {
        // Made in a part of the window that is still being put together, a little at a time: its rows come with it.
        if (count > 0 && rows.itemAt(count - 1) === null) {
            later.index = index
            later.under = under ?? lead
            later.restart()
            return
        }
        later.stop()
        placed = true
        counted = count
        atEnd = index < 0 || index >= count
        // Its first row under the room asked for over it, not the list's own top.
        atStart = index === 0 && !atEnd && (under ?? lead) === 0
        // In this order: none is wanted in between. A few entries may have room in the view, which they then fill from its
        // top; more are built from the end up.
        start = index
        first = !atEnd ? index : count > 6 ? count : 0
        last = first
        anchor = null
        past = -(under ?? lead)
        tall = 0
        making = null
        wanted = 0
        filling = true
        more.start()
    }
    // The rows waited for, for up to 40 ms: those the view shows, then any new ones under them.
    function fill() {
        if (!placed) return
        const room = Pace.room(list, 40)
        if (room === 0) return more.start()
        const began = Date.now()
        do {
            if (making === null) {
                const next = last < wanted || (filling && last < count) ? last : filling ? first - 1 : -1
                // One of a part of the window that is still being put together comes with it.
                if (next < 0 || rows.itemAt(next) === null) break
                if (next === last) last += 1
                else first -= 1
                making = rows.itemAt(next)
            }
            if (making.status === Loader.Loading) Pace.build(list, Math.max(1, room - (Date.now() - began)))
            if (making === null || making.status === Loader.Loading) break
            if (filling && making.shows) tall += making.height + spacing
            making = null
            if (tall >= height) filling = false
        } while (Date.now() - began < room)
        if (making === null && last === count && first === 0) filling = false
        if (!atEnd && anchor === null && last > start) anchor = rows.itemAt(start)
        body.forceLayout()
        column.forceLayout()
        // From the end up, what is in stands at the foot of the view.
        topMargin = filling && atEnd && last === count ? Math.max(0, height - contentHeight) : 0
        hold()
        if (filling || making !== null || last < wanted) more.start()
        else Qt.callLater(grow)
    }
    Timer { id: more; interval: 1; onTriggered: list.fill() }
    Timer {
        id: later
        property int index: -1
        property real under: 0
        interval: 16
        onTriggered: list.show(index, under)
    }
    /** The first row in view and how far under the view's top it is, to `show` it so again; null at the end. */
    function place() {
        // A row that came in above is not in the layout yet.
        body.forceLayout()
        column.forceLayout()
        hold()
        if (atEnd || (last === count && most() - contentY < 48)) return null
        for (let index = first; index < last; index++) {
            const row = rows.itemAt(index)
            const top = row === null ? 0 : body.y + row.y - contentY
            if (row !== null && row.visible && top + row.height > 0) return { index: index, under: top }
        }
        return null
    }
    /** Lets the rows go, for others in their place. */
    function clear() {
        later.stop()
        more.stop()
        placed = false
        filling = false
        building = false
        making = null
        wanted = 0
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
        // A scroll still on its way ends here: as it came to rest over what was just written, the end was no longer kept.
        smooth.mode = ""
        atEnd = true
        hold()
    }

    /** Where row `index` is: above what is in view (-1), below it (1), or with at least `edge` of it in view (0). */
    function side(index, edge) {
        const row = index >= first && index < last ? rows.itemAt(index) : null
        if (row === null) return index < first ? -1 : 1
        const top = body.y + row.y - contentY
        return top + row.height < edge ? -1 : top > height - edge ? 1 : 0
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
        else if (atStart) put(0)
        else if (anchor !== null) put(Math.min(most(), Math.max(0, body.y + anchor.y + past)))
    }
    // The reader moved the view.
    function take() {
        atStart = contentY <= 0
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
        while (placed && !filling && !building && making === null) {
            const after = last < count ? contentHeight - contentY - height : Infinity
            const before = first > 0 ? contentY : Infinity
            const near = Math.min(after, before)
            if (near === Infinity || (Motion.scrolling && near > height)) return
            const row = after <= before ? last++ : --first
            building = rows.itemAt(row)?.status !== Loader.Ready
        }
    }
    function rowBuilt() {
        building = false
        // In its place at once: until the column's next round it stood over the first row.
        if (!filling && making === null) {
            body.forceLayout()
            column.forceLayout()
        }
        Qt.callLater(grow)
    }
    Connections {
        target: Motion
        function onScrollingChanged() { if (!Motion.scrolling) list.grow() }
    }
    // New last rows under one that is built: first, as they are what the reader waits for.
    onCountChanged: {
        const wasWhole = last === counted
        counted = count
        if (!placed || !wasWhole || last >= count) return
        wanted = count
        more.start()
    }

    SmoothScroll {
        id: smooth
        parent: list
        anchors.fill: parent
        z: 10
        flickable: list
        onMoved: (up) => {
            if (up) list.atEnd = false
            list.moved()
        }
        onSettled: list.atEnd = list.atYEnd
    }
}
