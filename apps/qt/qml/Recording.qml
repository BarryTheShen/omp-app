pragma Singleton
import QtQuick
import "voice.mjs" as Voice

// The app's one recording and the box it belongs to (the web's `VoiceSession`): a chat's, a Workbench thread's or the one
// at the foot of a chat's Workbench. When that box leaves the screen the recording pauses, as nothing there would show
// that the microphone is on; it is in the box again when that comes back, also a text that came meanwhile.
Item {
    id: recording
    /** The boxes on the screen, in the order they came. */
    property var boxes: []
    readonly property alias parts: held
    readonly property alias voice: recorder
    /** A box has it: one whose microphone could not start holds nothing. */
    readonly property bool taken: recorder.phase !== "idle" && recorder.phase !== "error"
    /** The box of `place` is wanted, from the window `from`. */
    signal wanted(string place, var from)

    VoiceParts { id: held; session: Boxes.session }
    VoiceRecorder { id: recorder; parts: held; visible: home !== null }

    // What the server has not got yet is kept on this computer, by its server, and a start goes on with it.
    readonly property string unsent: held.jobs.length === 0 && recorder.unfinished === null ? "null"
        : JSON.stringify({ jobs: held.jobs, now: recorder.unfinished })
    onUnsentChanged: Qt.callLater(keep)
    /** The server whose kept recordings were taken up. */
    property string takenUpFor: ""
    function keep() {
        if (Boxes.session !== null && takenUpFor !== "" && takenUpFor === Boxes.session.server) Boxes.session.keepVoice(unsent)
    }
    function takeUp() {
        const session = Boxes.session
        if (session === null || session.server === "" || session.server === takenUpFor) return
        takenUpFor = session.server
        const kept = session.keptVoice()
        if (kept === "") return
        const back = Voice.takenUp(JSON.parse(kept), (url) => session.voiceFileBase64(url))
        held.jobs = back.jobs.concat(held.jobs)
        if (back.recording !== null) recorder.takeUp(back.recording)
        keep()
        held.next()
        look()
    }
    Component.onCompleted: takeUp()
    Connections {
        target: Boxes
        function onSessionChanged() { recording.takeUp() }
    }
    Connections {
        target: Boxes.session
        function onServerChanged() { recording.takeUp() }
    }

    function begin(box) {
        if (recorder.phase === "error") recorder.leave()
        if (recorder.phase !== "idle") return
        settle(box)
        recorder.start()
    }
    function settle(box) {
        recorder.home = box
        recorder.parent = box === null ? recording : box.slot
    }
    /** Where it is, in words that go on from "in". */
    function words() {
        return recorder.place.startsWith("reply:") ? "a Workbench thread"
            : recorder.place.startsWith("compose:") ? "Message the Workbench"
            : recorder.place.startsWith("new:agent:") ? "an agent's page" : "another chat's message box"
    }

    function came(box) {
        if (boxes.indexOf(box) === -1) boxes = boxes.concat([box])
        look()
    }
    function went(box) {
        boxes = boxes.filter((each) => each !== box)
        if (recorder.home === box) settle(null)
        // Once the window is drawn anew: the box may only have moved, or have its chat's id now.
        Qt.callLater(look)
    }
    /** Finds the recording its box, or turns the microphone off. */
    function look() {
        if (recorder.phase === "idle") return
        const at = recorder.home
        // A new chat that has its id now; not one in whose place another came.
        if (at !== null && recorder.place === "" && !recorder.moved) recorder.place = at.place
        if (at !== null && at.place === recorder.place && !(recorder.place === "" && recorder.moved)) return
        const next = recorder.place === "" ? undefined : boxes.find((each) => each.place === recorder.place)
        settle(next ?? null)
        if (next === undefined) recorder.pause()
    }
}
