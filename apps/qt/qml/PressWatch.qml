import QtQuick

// Tells of each press in what it lies over, and leaves the press and the pointer's shape to what is under it. A MouseArea
// that lets the press through still takes the shape: with a side panel or a second window open, no link of a chat showed
// the hand and no text the text cursor (the owner, 2026-12-22).
Item {
    id: watch
    signal pressed()
    PointHandler {
        onActiveChanged: if (active) watch.pressed()
    }
}
