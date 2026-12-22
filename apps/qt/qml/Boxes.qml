pragma Singleton
import QtQuick
import app.omp.desktop

// What Workbench's boxes hold until it is sent, by the web's keys (`compose:<chat>`, `reply:<thread>`, a card's answers,
// the New thread form): one store for the side panel and the dashboard, so a reply begun in one goes on in the other.
// Written down on this computer a moment after it changes: the app closed with a reply half written lost it.
Item {
    id: boxes
    /** Reads and writes the file. */
    readonly property Session file: Session {}
    /** The app's session, which tells what came of a send (`main.qml` sets it). */
    property var session: null
    property var kept: JSON.parse(file.keptBoxes())
    property var unwritten: ({})
    /** The box `from` holds `text` again: a message that did not go is in front of what it held. */
    signal cameBack(string from, string text, string problem)

    Component.onDestruction: write()
    Timer { id: soon; interval: 400; onTriggered: boxes.write() }
    function write() {
        const keys = Object.keys(unwritten)
        unwritten = ({})
        for (const key of keys) file.keepBox(key, kept[key] === undefined ? "" : JSON.stringify(kept[key]))
    }
    function keep(key, value) {
        if (kept[key] === value) return
        const next = Object.assign({}, kept)
        if (value === "" || value === undefined) delete next[key]
        else next[key] = value
        kept = next
        unwritten[key] = true
        soon.restart()
    }
    Connections {
        target: boxes.session
        /** A thread that was open under its stand-in goes on as the server's: what is written in it moves along. */
        function onPosted(id, thread, ms) {
            const written = boxes.kept["reply:" + id]
            if (written === undefined) return
            boxes.keep("reply:" + thread, written)
            boxes.keep("reply:" + id, undefined)
        }
        function onPostFailed(from, words, why) {
            const held = boxes.kept[from] ?? ""
            const text = held.trim() === "" ? words : words + "\n\n" + held
            boxes.keep(from, text)
            boxes.cameBack(from, text, "Not sent: " + why.replace(/\.$/, "") + ". Your words are back in the box.")
        }
    }
}
