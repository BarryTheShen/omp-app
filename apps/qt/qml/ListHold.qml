import QtQuick

// Whether somebody aims at something in the chat list, so that the rows of its helpers hold still: a mouse moves over it
// (the web's `sidebar/listHold.ts`). One that only lies there holds nothing up.
QtObject {
    id: hold
    property bool held: false
    /** Where it was last. */
    property point at: Qt.point(-1, -1)
    /** How long after its last move it still counts. */
    property int aims: 2000
    readonly property Timer rests: Timer { interval: hold.aims; onTriggered: hold.held = false }

    /** The mouse is at `point` of the window: rows that move under a still one move it over them, and that is no move. */
    function moved(point) {
        if (point.x === at.x && point.y === at.y) return
        at = Qt.point(point.x, point.y)
        held = true
        rests.restart()
    }
}
