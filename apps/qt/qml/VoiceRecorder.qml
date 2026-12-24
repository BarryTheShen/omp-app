import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia
import app.omp.desktop
import "voice.mjs" as Voice

// The app's one recording (`Recording.qml`), in the box it belongs to: a level of the time, Pause, Done, Send now and
// Cancel in the text's place. Qt records a 16 kHz mono PCM WAV, the exact format accepted by A1.speechToText.
Item {
    id: voice
    objectName: "voice-recorder"
    width: parent ? parent.width : 0
    height: implicitHeight
    implicitHeight: phase !== "idle" ? 112 : 0
    Keys.onPressed: (event) => {
        if (event.key === Qt.Key_Escape) {
            voice.stop(false, true)
            event.accepted = true
        } else if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)) {
            if (voice.phase !== "error")
                voice.finish((event.modifiers & (Qt.ControlModifier | Qt.MetaModifier)) !== 0)
            event.accepted = voice.phase !== "error"
        } else if (event.key === Qt.Key_P && !(event.modifiers & (Qt.ControlModifier | Qt.MetaModifier | Qt.AltModifier))) {
            voice.pauseResume()
            event.accepted = true
        } else event.accepted = false
    }
    /** The box it is in now (`MessageBox`); null while that is not on the screen: the microphone is off then. */
    property var home: null
    /** Which box it was begun in, and whether another chat came in place of a chat that had no id yet. */
    property string place: ""
    property bool moved: false
    /** A window's session, for the files it records to. */
    readonly property var session: Boxes.session
    required property VoiceParts parts
    /** Parts of this recording still on this computer. */
    readonly property int unsent: parts.jobs.length === 0 ? 0 : parts.waiting(recordingId)
    Connections {
        target: voice.parts
        function onSent(recording) {
            if (recording === voice.recordingId && voice.phase !== "idle") pollTimer.start()
        }
    }
    Connections {
        target: voice.home ? voice.home.session : null
        function onChatSwitched() { voice.moved = true }
    }
    property string phase: "idle"
    property string errorText: ""
    property string outputUrl: ""
    property string recordingId: ""
    property string transcript: ""
    property double startedAt: 0
    property int elapsedMs: 0
    property double recordedMs: 0
    /** The length of the part being recorded. */
    property double partMs: 0
    property var recordings: []
    property bool sendAfter: false
    property bool cancelAfter: false
    /** The parts recorded so far; the next one's index. */
    property int pieceIndex: 0
    /** The server is told how many parts it has, or will be. */
    property bool over: false
    /** What a start goes on with, had the app ended now (`Voice.takenUp`); null for nothing. */
    readonly property var unfinished: phase === "starting" || phase === "recording" || phase === "paused" || phase === "sending" ? ({
        recording: recordingId, startedAt: startedAt, place: place, index: pieceIndex, url: outputUrl, over: over,
        cancelled: cancelAfter, send: sendAfter
    }) : null
    /** The recorder ends one part to begin the next: the microphone is off for that moment only. */
    property bool cutting: false
    readonly property PortCalls calls: PortCalls {}

    function start() {
        if (phase !== "idle") return
        errorText = ""
        transcript = ""
        place = home.place
        moved = false
        phase = "starting"
        // Enter, Esc and P are the recording's.
        voice.forceActiveFocus()
        startedAt = Date.now()
        elapsedMs = 0
        recordedMs = 0
        partMs = 0
        pieceIndex = 0
        cutting = false
        over = false
        sendAfter = false
        cancelAfter = false
        recordingId = "qt-" + startedAt.toString(36) + "-" + Math.floor(Math.random() * 0xFFFFFF).toString(36)
        outputUrl = session.voiceFileUrl()
        captureMade = true
        recorder.record()
    }
    /** A recording the app ended in: its parts are on their way, and its text goes into its box once that is here. */
    function takeUp(kept) {
        if (phase !== "idle") return
        errorText = ""
        transcript = ""
        place = kept.place
        moved = false
        startedAt = kept.startedAt
        elapsedMs = 0
        recordedMs = 0
        partMs = 0
        pieceIndex = kept.index
        over = true
        sendAfter = kept.send
        cancelAfter = false
        recordingId = kept.recording
        phase = "sending"
        pollTimer.start()
    }
    function stop(send, cancel) {
        // Nothing records any more (it may still be on its way): the box is free at once, and what was said stays in
        // Recent recordings, or goes there once the server can be reached.
        if (cancel && (phase === "review" || phase === "error" || (phase === "sending" && outputUrl === ""))) {
            leave()
            return
        }
        if (cancel && phase === "sending") cancelAfter = true
        if (phase !== "recording" && phase !== "paused" && phase !== "starting") return
        sendAfter = send
        cancelAfter = cancel
        phase = "sending"
        if (recorder.recorderState === MediaRecorder.StoppedState) {
            takePart()
            finishParts()
            return
        }
        partMs = recorder.duration
        recorder.stop()
    }
    function leave() {
        const hadKeys = activeFocus
        phase = "idle"
        sendAfter = false
        cancelAfter = false
        if (hadKeys && home !== null) home.area.forceActiveFocus()
    }
    function pause() {
        if (phase !== "recording") return
        if (!cutting && recorder.recorderState === MediaRecorder.RecordingState) recorder.pause()
        phase = "paused"
    }
    function pauseResume() {
        if (phase === "recording") pause()
        else if (phase === "paused") {
            phase = "recording"
            if (recorder.recorderState === MediaRecorder.StoppedState) openPart()
            else recorder.record()
        }
    }
    function openPart() {
        if (phase !== "recording" || outputUrl !== "") return
        outputUrl = session.voiceFileUrl()
        recorder.record()
    }
    // The part just recorded goes to the server beside what is recorded next. One under 0.3 s (a click at Done) is left
    // out, as on the web.
    function takePart() {
        const url = outputUrl
        outputUrl = ""
        recordedMs += partMs
        elapsedMs = recordedMs
        if (url !== "" && partMs >= 300 && session.voiceFileBase64(url) !== "") {
            parts.add(recordingId, startedAt, pieceIndex, url)
            pieceIndex += 1
        } else if (url !== "") session.removeVoiceFile(url)
        partMs = 0
    }
    // The recorder stopped: to begin the next part, for Done or Cancel, or by itself (the microphone went away), which
    // pauses the recording.
    function partStopped() {
        if (phase !== "recording" && phase !== "paused" && phase !== "sending") return
        if (phase === "recording" && !cutting) {
            partMs = Math.max(partMs, recorder.duration)
            phase = "paused"
        }
        takePart()
        if (phase === "sending") finishParts()
        else if (phase === "recording") Qt.callLater(openPart)
        cutting = false
    }
    function finishParts() {
        over = true
        if (pieceIndex > 0) parts.finish(recordingId, pieceIndex)
        if (cancelAfter || recordedMs < 300) leave()
        else if (pieceIndex === 0) {
            phase = "error"
            errorText = "The microphone could not start."
        } else pollTimer.start()
    }
    function pollTranscription() {
        const asked = recordingId
        calls.call("A1.speechToText", "list", {}, (answer) => {
            recordings = answer.recordings
            if (asked !== recordingId || phase === "idle" || phase === "error" || phase === "review") return
            let found = null
            for (let i = 0; i < answer.recordings.length; i++)
                if (answer.recordings[i].id === recordingId) found = answer.recordings[i]
            if (found === null || found.pieces.length < pieceIndex) {
                pollTimer.start()
                return
            }
            transcript = found.text
            let pending = false
            let failed = false
            for (let i = 0; i < found.pieces.length; i++) {
                const piece = found.pieces[i]
                if (piece.state === "stored" || piece.state === "transcribing") pending = true
                if (piece.state === "failed") failed = true
            }
            // A part more, or one whose text is not there yet: asked again (the next part's arrival asks too).
            if (pending) {
                pollTimer.start()
                return
            }
            if (phase !== "sending" || outputUrl !== "") return
            if (failed) {
                phase = "review"
                errorText = "A part couldn't be transcribed. Retry it, or press Done to use the rest: the part stays in Recent recordings with its audio."
                return
            }
            finishText(sendAfter)
        }, () => { if (phase !== "idle") pollTimer.start() })
    }
    function finishText(send) {
        // With its box gone nobody would take the text: it waits there for Done.
        if (home === null) {
            phase = "review"
            errorText = "Written out. Done puts it in the box."
            return
        }
        const box = home
        const text = transcript
        leave()
        if (text === "") return
        if (send) box.spoken(text)
        else box.insert(text)
    }
    function finish(send) {
        if (phase === "review") finishText(send)
        else stop(send, false)
    }
    function retryFailed() {
        let current = null
        for (let i = 0; i < recordings.length; i++)
            if (recordings[i].id === recordingId) current = recordings[i]
        if (current === null) return
        const failed = []
        for (let i = 0; i < current.pieces.length; i++)
            if (current.pieces[i].state === "failed") failed.push(current.pieces[i].index)
        phase = "sending"
        function retryAt(at) {
            if (at >= failed.length) {
                pollTimer.start()
                return
            }
            calls.call("A1.speechToText", "retry", { recordingId: recordingId, index: failed[at] },
                () => retryAt(at + 1), (failure) => { phase = "review"; errorText = failure })
        }
        retryAt(0)
    }

    // The microphone's session, made at the first recording: Qt Multimedia takes about 20 ms to make one.
    property bool captureMade: false
    readonly property var recorder: capture.item === null ? null : capture.item.recorder
    Loader {
        id: capture
        active: voice.captureMade
        sourceComponent: Component {
            CaptureSession {
                audioInput: AudioInput {}
                recorder: MediaRecorder {
                    outputLocation: voice.outputUrl
                    mediaFormat.fileFormat: MediaFormat.Wave
                    mediaFormat.audioCodec: MediaFormat.Wave
                    audioSampleRate: 16000
                    audioChannelCount: 1
                    onRecorderStateChanged: {
                        if (recorderState === MediaRecorder.RecordingState && voice.phase === "starting") {
                            voice.phase = "recording"
                            // Its box went while the microphone was being asked for.
                            if (voice.home === null) voice.pause()
                        }
                        // Cancelled before the microphone was on: it goes off again.
                        else if (recorderState === MediaRecorder.RecordingState && voice.phase === "idle") stop()
                        if (recorderState === MediaRecorder.StoppedState) voice.partStopped()
                    }
                    onErrorOccurred: (error, message) => {
                        voice.outputUrl = ""
                        voice.cutting = false
                        // Said before: those parts are a recording of their own, in Recent recordings.
                        if (voice.pieceIndex > 0) parts.finish(voice.recordingId, voice.pieceIndex)
                        voice.phase = "error"
                        voice.errorText = (message === "" ? Voice.status("error", 0) : Voice.microphoneError(message))
                            + (voice.pieceIndex > 0 ? " What you said before is in Recent recordings." : "")
                    }
                }
            }
        }
    }
    Timer {
        interval: 200
        repeat: true
        running: voice.phase === "recording"
        onTriggered: {
            if (voice.cutting || recorder.recorderState !== MediaRecorder.RecordingState) return
            voice.partMs = recorder.duration
            voice.elapsedMs = voice.recordedMs + voice.partMs
            if (voice.partMs < 30000) return
            // A part every 30 s: it goes while the next one is recorded.
            if (voice.pieceIndex < 999) voice.cutting = true
            else voice.phase = "sending"
            recorder.stop()
        }
    }
    Timer {
        id: pollTimer
        interval: 1000
        repeat: false
        onTriggered: voice.pollTranscription()
    }
    ColumnLayout {
        visible: voice.phase !== "idle"
        width: parent.width
        spacing: 6
        Label {
            Layout.fillWidth: true
            text: voice.phase === "paused" ? "Paused: the microphone is off. Resume to go on in the same recording."
                : voice.phase === "review" || voice.phase === "error" ? voice.errorText
                : voice.phase === "recording" && voice.unsent > 1
                    ? voice.unsent + " parts saved on this device; they go when the connection is back"
                : Voice.status(voice.phase, voice.unsent)
            color: voice.phase === "error" ? Theme.bad : Theme.t2
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            visible: voice.transcript !== ""
            text: voice.transcript
            color: Theme.t1
            wrapMode: Text.Wrap
        }
        RowLayout {
            Layout.fillWidth: true
            SettingRow.Plain {
                text: "Cancel"
                readonly property bool finishing: voice.phase === "sending"
                Accessible.name: finishing ? "Back to typing: the text comes to Recent recordings" : "Cancel: keep the recording in Recent recordings"
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: finishing ? "Back to typing (Esc): the text comes to Recent recordings" : "Cancel (Esc): the recording stays in Recent recordings"
                onClicked: voice.stop(false, true)
            }
            SettingRow.Plain {
                text: voice.phase === "paused" ? "Resume" : "Pause"
                visible: voice.phase === "recording" || voice.phase === "paused"
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: voice.phase === "paused" ? "Resume (P): go on in the same recording" : "Pause (P): the microphone goes off; Resume goes on in the same recording"
                onClicked: voice.pauseResume()
            }
            Label { Layout.fillWidth: true; text: Voice.clock(voice.elapsedMs); color: Theme.t2; font.features: ({ "tnum": 1 }) }
            SettingRow.Plain { text: "Recent"; onClicked: voice.home.openRecent() }
            SettingRow.Plain { text: "Done"; enabled: Voice.canFinish(voice.phase); ToolTip.delay: Theme.tipDelay; ToolTip.visible: hovered; ToolTip.text: "Done (Enter): the text goes into the box"; onClicked: voice.finish(false) }
            SettingRow.Plain { text: "Send now"; enabled: Voice.canFinish(voice.phase); ToolTip.delay: Theme.tipDelay; ToolTip.visible: hovered; ToolTip.text: "Send now (Ctrl+Enter): the text goes as a message once every part is in"; onClicked: voice.finish(true) }
            SettingRow.Plain { text: "Retry"; visible: voice.phase === "review" && voice.errorText.startsWith("A part"); onClicked: voice.retryFailed() }
            SettingRow.Plain {
                text: "Try again"
                visible: voice.phase === "error"
                onClicked: {
                    voice.leave()
                    voice.start()
                }
            }
        }
    }
}
