import QtQuick

// What was recorded, on its way to the server: each part of a recording (a WAV file on this computer) in order, then how
// many the recording has. A part's file stays until the server has all of it: what could not be sent goes again when the
// connection is back, and every 10 s, while the recording goes on or the box is long free again (the web's `drain`).
Item {
    id: parts
    required property var session
    /** Parts and ends of recordings not yet with the server, the first being sent: `{ recording, startedAt, index, url }`
     *  or `{ recording, count }`. */
    property var jobs: []
    property bool sending: false
    /** The server has one more part of this recording. */
    signal sent(string recording)
    readonly property PortCalls calls: PortCalls {}

    function add(recording, startedAt, index, url) {
        jobs = jobs.concat([{ recording: recording, startedAt: startedAt, index: index, url: url }])
        next()
    }
    function finish(recording, count) {
        jobs = jobs.concat([{ recording: recording, count: count }])
        next()
    }
    /** How many parts are still on this computer, of one recording or of all (""). */
    function waiting(recording) {
        return jobs.filter((job) => job.url !== undefined && (recording === "" || job.recording === recording)).length
    }

    function next() {
        if (sending || jobs.length === 0) return
        sending = true
        again.stop()
        const job = jobs[0]
        if (job.url === undefined) {
            calls.call("A1.speechToText", "finish", { recordingId: job.recording, pieceCount: job.count }, () => done(job), failed)
            return
        }
        const encoded = session.voiceFileBase64(job.url)
        const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0
        send(job, encoded, encoded.length / 4 * 3 - padding, 0)
    }
    function send(job, encoded, size, offset) {
        const start = offset / 3 * 4
        const data = encoded.slice(start, start + Math.floor(512 * 1024 / 3) * 4)
        const end = offset + data.length / 4 * 3
        calls.call("A1.speechToText", "putPiece", {
            recordingId: job.recording, startedAt: job.startedAt, index: job.index, offset: offset, data: data, size: size
        }, () => {
            if (end < size) send(job, encoded, size, end)
            else done(job)
        }, failed)
    }
    function done(job) {
        if (job.url !== undefined) session.removeVoiceFile(job.url)
        jobs = jobs.slice(1)
        sending = false
        if (job.url !== undefined) sent(job.recording)
        next()
    }
    function failed() {
        sending = false
        again.restart()
    }
    Timer {
        id: again
        interval: 10000
        onTriggered: parts.next()
    }
    Connections {
        target: parts.session
        function onStateChanged() { if (parts.session.state === "connected") parts.next() }
    }
}
