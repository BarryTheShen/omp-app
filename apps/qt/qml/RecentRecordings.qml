import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia
import "voice.mjs" as Voice

// What was recorded lately, kept on the server with its audio (the web's `RecentRecordings.tsx`), for one box: Insert puts
// a recording's words into it, Attach audio its sound.
Item {
    id: recent
    required property var session
    /** The box it was opened from (`MessageBox`). */
    required property var box
    property var recordings: []
    property string playbackUrl: ""
    property string playingId: ""
    property string audioProblem: ""
    property string deletingId: ""
    property bool audioLoading: false
    property bool attachingAudio: false
    property int audioRequest: 0
    property var pendingAudioFiles: []
    readonly property PortCalls calls: PortCalls {}

    function open() {
        read()
        dialog.open()
    }
    function read() {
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
                box.attached([fileUrl.slice(7)])
                const pending = pendingAudioFiles.slice()
                pending.push(fileUrl)
                pendingAudioFiles = pending
                playbackUrl = ""
                cleanupTimer.restart()
                dialog.close()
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
            if (at >= failed.length) { read(); return }
            calls.call("A1.speechToText", "retry", { recordingId: recording.id, index: failed[at] },
                () => retryAt(at + 1), (failure) => { audioProblem = failure })
        }
        retryAt(0)
    }

    AudioOutput { id: playbackOutput }
    MediaPlayer {
        id: player
        audioOutput: playbackOutput
        onMediaStatusChanged: if (mediaStatus === MediaPlayer.EndOfMedia) recent.stopPlayback()
        onErrorOccurred: (error, message) => {
            recent.audioProblem = message
            recent.stopPlayback()
        }
    }
    Timer {
        id: cleanupTimer
        interval: 300000
        repeat: false
        onTriggered: {
            for (let i = 0; i < recent.pendingAudioFiles.length; i++) recent.session.removeVoiceFile(recent.pendingAudioFiles[i])
            recent.pendingAudioFiles = []
        }
    }

    // The app's own dialog (as the web's): a plain Dialog was white on the dark theme (live test, 2026-12-10).
    AppDialog {
        id: dialog
        title: "Recent recordings"
        description: "What you said, kept on the server with its audio. A part that couldn't be transcribed keeps its audio for Retry."
        wide: 560
        onClosed: recent.stopPlayback()
        footer: [
            Item { Layout.fillWidth: true },
            AppButton { size: "sm"; variant: "outline"; text: "Close"; onClicked: dialog.close() }
        ]
        Label {
            Layout.fillWidth: true
            visible: recent.audioProblem !== ""
            text: recent.audioProblem
            color: Theme.bad
            wrapMode: Text.Wrap
        }
        Label {
            readonly property int count: Recording.parts.jobs.length === 0 ? 0 : Recording.parts.waiting("")
            Layout.fillWidth: true
            visible: count > 0
            text: (count === 1 ? "1 part is" : count + " parts are") + " still on this computer, and will be here once the server has " + (count === 1 ? "it." : "them.")
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            visible: recent.recordings.length === 0
            text: "No recordings yet."
            color: Theme.t3
            horizontalAlignment: Text.AlignHCenter
        }
        ListView {
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(contentHeight, (dialog.parent ? dialog.parent.height : 600) - 220)
            clip: true
            spacing: 8
            model: recent.recordings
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
                            onClicked: { recent.box.insert(recentRecording.modelData.text); dialog.close() }
                        }
                        SettingRow.Plain {
                            text: "Copy"
                            enabled: recentRecording.modelData.text !== ""
                            onClicked: recent.session.copyText(recentRecording.modelData.text)
                        }
                        SettingRow.Plain {
                            visible: recent.box.takesFiles
                            text: recent.audioLoading && recent.attachingAudio ? "Attaching…" : "Attach audio"
                            enabled: !recent.audioLoading && recent.audioReady(recentRecording.modelData)
                            ToolTip.visible: hovered
                            ToolTip.delay: Theme.tipDelay
                            ToolTip.text: "Attach the recording's audio to the message, for the AI to use"
                            onClicked: recent.playAudio(recentRecording.modelData, true)
                        }
                        SettingRow.Plain {
                            text: recent.playingId === recentRecording.modelData.id ? "Stop" : recent.audioLoading && !recent.attachingAudio ? "Loading…" : "Play"
                            enabled: !recent.audioLoading && recent.audioReady(recentRecording.modelData)
                            onClicked: recent.playingId === recentRecording.modelData.id ? recent.stopPlayback() : recent.playAudio(recentRecording.modelData, false)
                        }
                        SettingRow.Plain {
                            text: "Retry"
                            visible: recentRecording.failedCount > 0
                            onClicked: recent.retryRecording(recentRecording.modelData)
                        }
                        SettingRow.Plain {
                            text: recent.deletingId === recentRecording.modelData.id ? "Delete it?" : "Delete"
                            danger: true
                            onClicked: {
                                if (recent.deletingId !== recentRecording.modelData.id) {
                                    recent.deletingId = recentRecording.modelData.id
                                    return
                                }
                                recent.deletingId = ""
                                recent.calls.call("A1.speechToText", "discard", { recordingId: recentRecording.modelData.id },
                                    () => recent.read(), (failure) => { recent.audioProblem = failure })
                            }
                        }
                    }
                    Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
                }
        }
    }
}
