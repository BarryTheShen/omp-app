import QtQuick

// A column's edge that resizes it, as the web app's window splitters (`ListEdge.tsx`, the side pane's sash): a drag moves
// it, the arrow keys move it while it has the keys, and a double click gives the column its own width back. Laid over the
// column's edge; `growsLeft` for an edge on the column's left (the side panel's), where a drag to the left widens it.
Item {
    id: edge
    /** The column's width now. */
    required property real current
    property real minimum: 180
    property real maximum: 480
    /** How far an arrow key moves it. */
    property real step: 16
    property bool growsLeft: false
    /** Said to people who use a screen reader: what the edge resizes. */
    property string label: ""
    /** A width while dragging or keyed, held between the limits. */
    signal resized(real px)
    /** The drag or the keys stopped: the width reached is the one to keep. */
    signal settled(real px)
    /** A double click: the column's own width again. */
    signal reset()

    width: 8
    activeFocusOnTab: true
    Accessible.role: Accessible.Separator
    Accessible.name: label
    function held(px) { return Math.round(Math.min(maximum, Math.max(minimum, px))) }

    Rectangle {
        anchors.horizontalCenter: parent.horizontalCenter
        width: 2
        height: parent.height
        color: edge.activeFocus ? Theme.l3 : Theme.l2
        visible: area.containsMouse || area.pressed || edge.activeFocus
    }
    MouseArea {
        id: area
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.SizeHorCursor
        property real fromX: 0
        property real fromWidth: 0
        property real reached: 0
        onPressed: (mouse) => {
            fromX = mapToGlobal(mouse.x, 0).x
            fromWidth = edge.current
            reached = fromWidth
        }
        onPositionChanged: (mouse) => {
            if (!pressed) return
            const moved = mapToGlobal(mouse.x, 0).x - fromX
            reached = edge.held(fromWidth + (edge.growsLeft ? -moved : moved))
            edge.resized(reached)
        }
        onReleased: if (reached !== fromWidth) edge.settled(reached)
        onDoubleClicked: edge.reset()
    }
    Keys.onLeftPressed: {
        const px = edge.held(edge.current + (edge.growsLeft ? edge.step : -edge.step))
        edge.resized(px)
        edge.settled(px)
    }
    Keys.onRightPressed: {
        const px = edge.held(edge.current + (edge.growsLeft ? -edge.step : edge.step))
        edge.resized(px)
        edge.settled(px)
    }
}
