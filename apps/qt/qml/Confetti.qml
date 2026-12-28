import QtQuick
import app.omp.desktop
import "vendor/round.mjs" as R

// Paper falling over a round's end, the web's (`confetti.ts`, `RoundEnd.tsx`): thrown up from both sides, it falls and
// fades. It takes no press.
Item {
    id: paper
    property var pieces: []
    /** Seconds since it was thrown. */
    property real time: 0
    readonly property bool falls: pieces.length > 0 && time <= R.CONFETTI_S
    visible: falls
    // Once its place is as large as it gets.
    Timer { interval: 0; running: true; onTriggered: paper.fling() }
    function fling() {
        const warm = ["#ffb35c", "#ff8a65", "#ffd76a"]
        pieces = R.confetti({ width: width, height: height }, [Theme.accentInk, Theme.warn, Theme.bad].concat(warm))
    }
    FrameAnimation {
        running: paper.falls
        onTriggered: paper.time = elapsedTime
    }
    Repeater {
        model: paper.pieces
        delegate: Rectangle {
            id: piece
            required property var modelData
            readonly property var at: R.pieceAt(modelData, paper.time)
            x: at.x
            y: at.y
            width: modelData.width
            height: modelData.height
            color: modelData.color
            opacity: at.opacity
            antialiasing: true
            // About its own middle: turned, and as tall as it stands to the eye.
            transform: [
                Scale { origin.y: piece.height / 2; yScale: piece.at.flip },
                Rotation { origin.x: piece.width / 2; origin.y: piece.height / 2; angle: piece.at.turn }
            ]
        }
    }
}
