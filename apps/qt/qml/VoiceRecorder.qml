import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia
import "keys.mjs" as KeyTable
import "voice.mjs" as Voice

// Microphone recording in the composer. Qt records a 16 kHz mono PCM WAV, the exact format accepted by A1.speechToText.
Item {
    id: voice
    objectName: "voice-input"
    visible: ready || phase !== "idle"
    // Nothing above the box while idle: the mic sits beside Send (`ChatView`), as the web's; the recorder's own strip
    // shows while it records or reviews. Kept visible (its Alt+V shortcut works) at no height.
    implicitHeight: phase === "idle" ? 0 : 112
    focus: phase !== "idle"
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
    required property var session
    required property var chatView
    required property var box
    /** Sends a recording's words at once (Send now): into the chat, unless the box is a thread's. */
    property var sendText: (text) => session.send(text, false)
    // Voice input on and a server named (`session.speechSettings`, followed as the web's `useVoiceSettings`): the mic
    // shows as soon as Settings turns it on, in a chat already open.
    readonly property var settings: session.speechSettings === "" ? null : JSON.parse(session.speechSettings).settings
    readonly property bool ready: settings !== null && settings !== undefined && settings.enabled && settings.servers.length > 0
    property string phase: "idle"
    property string errorText: ""
    property string outputUrl: ""
    property string recordingId: ""
    property string transcript: ""
    property double startedAt: 0
    property int elapsedMs: 0
    property double recordedMs: 0
    property double currentSegmentMs: 0
    property var recordings: []
    property bool sendAfter: false
    property bool cancelAfter: false
    property int pieceIndex: 0
    property bool autoContinue: false
    property string playbackUrl: ""
    property string playingId: ""
    property string audioProblem: ""
    property string deletingId: ""
    property bool audioLoading: false
    property bool attachingAudio: false
    property int audioRequest: 0
    property var pendingAudioFiles: []
    readonly property PortCalls calls: PortCalls {}

    function start() {
        if (!ready || phase !== "idle") return
        errorText = ""
        phase = "starting"
        startedAt = Date.now()
        elapsedMs = 0
        recordedMs = 0
        currentSegmentMs = 0
        pieceIndex = 0
        autoContinue = false
        recordingId = "qt-" + startedAt.toString(36) + "-" + Math.floor(Math.random() * 0xFFFFFF).toString(36)
        outputUrl = session.voiceFileUrl()
        captureMade = true
        recorder.record()
    }
    function stop(send, cancel) {
        if (cancel && phase === "review") {
            phase = "idle"
            sendAfter = false
            cancelAfter = false
            return
        }
        if (cancel && phase === "error" && outputUrl === "") {
            phase = "idle"
            return
        }
        if (phase !== "recording" && phase !== "paused" && phase !== "starting") return
        sendAfter = send
        cancelAfter = cancel
        autoContinue = false
        currentSegmentMs = recorder.duration
        phase = "sending"
        recorder.stop()
    }
    function pauseResume() {
        if (phase === "recording") {
            recorder.pause()
            phase = "paused"
        } else if (phase === "paused") {
            recorder.record()
            phase = "recording"
        }
    }
    function upload() {
        const encoded = session.voiceFileBase64(outputUrl)
        if (encoded === "") {
            session.removeVoiceFile(outputUrl)
            outputUrl = ""
            autoContinue = false
            phase = "error"
            errorText = "The microphone could not start."
            return
        }
        const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0
        const size = encoded.length / 4 * 3 - padding
        const chunkChars = Math.floor(512 * 1024 / 3) * 4
        function sendChunk(offset) {
            const start = offset / 3 * 4
            const data = encoded.slice(start, start + chunkChars)
            const tail = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0
            const length = data.length / 4 * 3 - tail
            calls.call("A1.speechToText", "putPiece", {
                recordingId: recordingId, startedAt: startedAt, index: pieceIndex, offset: offset, data: data, size: size
            }, () => {
                if (offset + length < size) {
                    sendChunk(offset + length)
                    return
                }
                if (autoContinue) {
                    session.removeVoiceFile(outputUrl)
                    recordedMs += currentSegmentMs
                    currentSegmentMs = 0
                    autoContinue = false
                    pieceIndex += 1
                    outputUrl = session.voiceFileUrl()
                    phase = "starting"
                    recorder.record()
                    pollTimer.start()
                    return
                }
                calls.call("A1.speechToText", "finish", { recordingId: recordingId, pieceCount: pieceIndex + 1 }, () => {
                    session.removeVoiceFile(outputUrl)
                    recordedMs += currentSegmentMs
                    currentSegmentMs = 0
                    elapsedMs = recordedMs
                    pollTimer.start()
                }, (failure) => { phase = "error"; errorText = failure })
            }, (failure) => { phase = "error"; errorText = failure })
        }
        sendChunk(0)
    }
    function pollTranscription() {
        calls.call("A1.speechToText", "list", {}, (answer) => {
            let found = null
            for (let i = 0; i < answer.recordings.length; i++)
                if (answer.recordings[i].id === recordingId) found = answer.recordings[i]
            recordings = answer.recordings
            if (found === null || found.pieces.length < pieceIndex + 1) {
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
            if (phase === "recording" || phase === "starting") {
                pollTimer.start()
                return
            }
            if (pending) {
                pollTimer.start()
                return
            }
            if (cancelAfter) {
                phase = "idle"
                cancelAfter = false
                return
            }
            if (failed) {
                phase = "review"
                errorText = "A part couldn't be transcribed. Retry it, or press Done to use the rest: the part stays in Recent recordings with its audio."
                return
            }
            finishText(sendAfter)
        }, () => { pollTimer.start() })
    }
    function finishText(send) {
        phase = "idle"
        if (send && transcript !== "") sendText(transcript)
        else if (transcript !== "") {
            const start = Math.min(box.selectionStart, box.selectionEnd)
            box.remove(start, Math.max(box.selectionStart, box.selectionEnd))
            box.insert(start, transcript)
            box.cursorPosition = start + transcript.length
            box.forceActiveFocus()
        }
        sendAfter = false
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
    function readRecent() {
        calls.call("A1.speechToText", "list", {}, (answer) => { recordings = answer.recordings }, () => {})
    }
    function audioReady(recording) {
        if (recording.pieceCount === undefined) return false
        for (let i = 0; i < recording.pieces.length; i++)
            if (recording.pieces[i].state === "stored" || recording.pieces[i].state === "transcribing") return false
        return true
    }
    function playAudio(recording, attach) {
        if (audioLoading || !audioReady(recording)) return
        stopPlayback()
        audioRequest += 1
        const request = audioRequest
        audioProblem = ""
        audioLoading = true
        attachingAudio = attach
        playbackUrl = session.voiceFileUrl()
        fetchAudio(recording, 0, attach, request)
    }
    function fetchAudio(recording, offset, attach, request) {
        calls.call("A1.speechToText", "audio", { recordingId: recording.id, offset: offset }, (answer) => {
            if (request !== audioRequest) return
            if (!session.writeVoiceFileBase64(playbackUrl, answer.data, offset > 0)) {
                session.removeVoiceFile(playbackUrl)
                playbackUrl = ""
                audioLoading = false
                attachingAudio = false
                audioProblem = "The audio could not be " + (attach ? "attached." : "played.")
                return
            }
            const length = Voice.byteLength(answer.data)
            if (offset + length < answer.size) {
                fetchAudio(recording, offset + length, attach, request)
                return
            }
            audioLoading = false
            attachingAudio = false
            if (attach) {
                const fileUrl = playbackUrl
                chatView.attachPaths([fileUrl.slice(7)])
                const pending = pendingAudioFiles.slice()
                pending.push(fileUrl)
                pendingAudioFiles = pending
                playbackUrl = ""
                cleanupTimer.restart()
                recentDialog.close()
            } else {
                playingId = recording.id
                player.source = playbackUrl
                player.play()
            }
        }, (failure) => {
            if (request !== audioRequest) return
            session.removeVoiceFile(playbackUrl)
            playbackUrl = ""
            audioLoading = false
            attachingAudio = false
            audioProblem = "The audio could not be " + (attach ? "attached: " : "played: ") + failure
        })
    }
    function stopPlayback() {
        const oldPath = playbackUrl
        audioRequest += 1
        audioLoading = false
        attachingAudio = false
        playingId = ""
        player.stop()
        if (oldPath !== "") session.removeVoiceFile(oldPath)
        playbackUrl = ""
    }
    function retryRecording(recording) {
        const failed = []
        for (let i = 0; i < recording.pieces.length; i++)
            if (recording.pieces[i].state === "failed") failed.push(recording.pieces[i].index)
        function retryAt(at) {
            if (at >= failed.length) { readRecent(); return }
            calls.call("A1.speechToText", "retry", { recordingId: recording.id, index: failed[at] },
                () => retryAt(at + 1), (failure) => { audioProblem = failure })
        }
        retryAt(0)
    }
    function keepText(text) {
        const start = Math.min(box.selectionStart, box.selectionEnd)
        box.remove(start, Math.max(box.selectionStart, box.selectionEnd))
        box.insert(start, text)
        box.cursorPosition = start + text.length
        box.forceActiveFocus()
    }
    Component.onCompleted: readRecent()

    // The microphone's session, made at the first recording, not with each pane: Qt Multimedia takes about 20 ms to
    // make one, on every chat pane the app opens at start (round 33's start-up profile).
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
                        if (recorderState === MediaRecorder.RecordingState && voice.phase === "starting") voice.phase = "recording"
                        if (recorderState === MediaRecorder.StoppedState && voice.phase === "sending") voice.upload()
                    }
                    onErrorOccurred: (error, message) => {
                        voice.outputUrl = ""
                        voice.phase = "error"
                        voice.errorText = message === "" ? Voice.status("error", 0) : Voice.microphoneError(message)
                    }
                }
            }
        }
    }
    AudioOutput { id: playbackOutput }
    MediaPlayer {
        id: player
        audioOutput: playbackOutput
        onMediaStatusChanged: if (mediaStatus === MediaPlayer.EndOfMedia) voice.stopPlayback()
        onErrorOccurred: (error, message) => {
            voice.audioProblem = message
            voice.stopPlayback()
        }
    }
    Timer {
        id: cleanupTimer
        interval: 300000
        repeat: false
        onTriggered: {
            for (let i = 0; i < voice.pendingAudioFiles.length; i++) voice.session.removeVoiceFile(voice.pendingAudioFiles[i])
            voice.pendingAudioFiles = []
        }
    }
    Timer {
        interval: 200
        repeat: true
        running: voice.phase === "recording"
        onTriggered: {
            voice.elapsedMs = voice.recordedMs + recorder.duration
            if (recorder.duration >= 30000) {
                voice.autoContinue = voice.pieceIndex < 999
                voice.currentSegmentMs = recorder.duration
                voice.phase = "sending"
                recorder.stop()
            }
        }
    }
    Timer {
        id: pollTimer
        interval: 1000
        repeat: false
        onTriggered: voice.pollTranscription()
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("voice").hotkey)
        enabled: voice.ready && (box.activeFocus || voice.phase !== "idle")
        onActivated: voice.start()
    }

    function openRecent() {
        readRecent()
        recentDialog.open()
    }

    ColumnLayout {
        visible: voice.phase !== "idle"
        width: parent.width
        spacing: 6
        Label {
            Layout.fillWidth: true
            text: voice.phase === "paused" ? "Paused: the microphone is off. Resume to go on in the same recording."
                : voice.phase === "review" || voice.phase === "error" ? voice.errorText
                : Voice.status(voice.phase, 0)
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
                Accessible.name: "Cancel: keep the recording in Recent recordings"
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: "Cancel (Esc): the recording stays in Recent recordings"
                enabled: voice.phase !== "sending"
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
            SettingRow.Plain { text: "Recent"; onClicked: { voice.readRecent(); recentDialog.open() } }
            SettingRow.Plain { text: "Done"; enabled: Voice.canFinish(voice.phase); ToolTip.delay: Theme.tipDelay; ToolTip.visible: hovered; ToolTip.text: "Done (Enter): the text goes into the box"; onClicked: voice.finish(false) }
            SettingRow.Plain { text: "Send now"; enabled: Voice.canFinish(voice.phase); ToolTip.delay: Theme.tipDelay; ToolTip.visible: hovered; ToolTip.text: "Send now (Ctrl+Enter): the text goes as a message once every part is in"; onClicked: voice.finish(true) }
            SettingRow.Plain { text: "Retry"; visible: voice.phase === "review"; onClicked: voice.retryFailed() }
            SettingRow.Plain {
                text: "Try again"
                visible: voice.phase === "error"
                onClicked: {
                    if (voice.outputUrl !== "") {
                        voice.phase = "sending"
                        voice.upload()
                    } else {
                        voice.phase = "idle"
                        voice.start()
                    }
                }
            }
        }
 
    }

    // The app's own dialog (as the web's): a plain Dialog was white on the dark theme (live test, 2026-12-10).
    AppDialog {
        id: recentDialog
        title: "Recent recordings"
        description: "What you said, kept on the server with its audio. A part that couldn't be transcribed keeps its audio for Retry."
        wide: 560
        onClosed: voice.stopPlayback()
        footer: [
            Item { Layout.fillWidth: true },
            AppButton { size: "sm"; variant: "outline"; text: "Close"; onClicked: recentDialog.close() }
        ]
        Label {
            Layout.fillWidth: true
            visible: voice.audioProblem !== ""
            text: voice.audioProblem
            color: Theme.bad
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            visible: voice.recordings.length === 0
            text: "No recordings yet."
            color: Theme.t3
            horizontalAlignment: Text.AlignHCenter
        }
        ListView {
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(contentHeight, (recentDialog.parent ? recentDialog.parent.height : 600) - 220)
            clip: true
            spacing: 8
            model: voice.recordings
                delegate: ColumnLayout {
                    id: recentRecording
                    required property var modelData
                    width: ListView.view.width
                    spacing: 4
                    readonly property int waitingCount: modelData.pieces.filter((piece) => piece.state === "stored" || piece.state === "transcribing").length
                    readonly property int failedCount: modelData.pieces.filter((piece) => piece.state === "failed").length
                    RowLayout {
                        Layout.fillWidth: true
                        Label { text: Voice.recordedAt(recentRecording.modelData.startedAt); color: Theme.t3; font.pixelSize: Theme.small }
                        Label { text: "·"; color: Theme.t3; font.pixelSize: Theme.small }
                        Label {
                            text: Voice.recordingLength(recentRecording.modelData.pieces.reduce((sum, piece) => sum + piece.ms, 0))
                            color: Theme.t3
                            font.pixelSize: Theme.small
                        }
                        Label {
                            visible: recentRecording.waitingCount > 0
                            text: "· writing out " + recentRecording.waitingCount + "…"
                            color: Theme.t3
                            font.pixelSize: Theme.small
                        }
                        Label {
                            visible: recentRecording.failedCount > 0
                            text: "· " + recentRecording.failedCount + " " + (recentRecording.failedCount === 1 ? "part" : "parts") + " not transcribed"
                            color: Theme.bad
                            font.pixelSize: Theme.small
                        }
                    }
                    Label {
                        Layout.fillWidth: true
                        text: recentRecording.modelData.text === "" ? "No text yet." : recentRecording.modelData.text
                        color: recentRecording.modelData.text === "" ? Theme.t3 : Theme.t1
                        wrapMode: Text.Wrap
                    }
                    RowLayout {
                        Layout.fillWidth: true
                        SettingRow.Plain {
                            text: "Insert"
                            enabled: recentRecording.modelData.text !== ""
                            onClicked: { voice.keepText(recentRecording.modelData.text); recentDialog.close() }
                        }
                        SettingRow.Plain {
                            text: "Copy"
                            enabled: recentRecording.modelData.text !== ""
                            onClicked: voice.session.copyText(recentRecording.modelData.text)
                        }
                        SettingRow.Plain {
                            text: voice.audioLoading && voice.attachingAudio ? "Attaching…" : "Attach audio"
                            enabled: !voice.audioLoading && voice.audioReady(recentRecording.modelData)
                            ToolTip.visible: hovered
                            ToolTip.delay: Theme.tipDelay
                            ToolTip.text: "Attach the recording's audio to the message, for the AI to use"
                            onClicked: voice.playAudio(recentRecording.modelData, true)
                        }
                        SettingRow.Plain {
                            text: voice.playingId === recentRecording.modelData.id ? "Stop" : voice.audioLoading && !voice.attachingAudio ? "Loading…" : "Play"
                            enabled: !voice.audioLoading && voice.audioReady(recentRecording.modelData)
                            onClicked: voice.playingId === recentRecording.modelData.id ? voice.stopPlayback() : voice.playAudio(recentRecording.modelData, false)
                        }
                        SettingRow.Plain {
                            text: "Retry"
                            visible: recentRecording.failedCount > 0
                            onClicked: voice.retryRecording(recentRecording.modelData)
                        }
                        SettingRow.Plain {
                            text: voice.deletingId === recentRecording.modelData.id ? "Delete it?" : "Delete"
                            danger: true
                            onClicked: {
                                if (voice.deletingId !== recentRecording.modelData.id) {
                                    voice.deletingId = recentRecording.modelData.id
                                    return
                                }
                                voice.deletingId = ""
                                voice.calls.call("A1.speechToText", "discard", { recordingId: recentRecording.modelData.id },
                                    () => voice.readRecent(), (failure) => { voice.audioProblem = failure })
                            }
                        }
                    }
                    Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                }
        }
    }
}
