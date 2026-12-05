import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia
import "voice.mjs" as Voice

// Settings → App → Voice input, using the server's speech-to-text settings and recordings.
ColumnLayout {
    id: voice
    required property var session
    property var settings: null
    property string revision: ""
    property var drafts: []
    property string said: ""
    property bool failed: false
    property string deletingId: ""
    property var recordings: []
    property string audioUrl: ""
    property string playingId: ""
    property bool audioLoading: false
    property int audioRequest: 0
    readonly property PortCalls calls: PortCalls {}

    function read() {
        calls.call("A1.speechToText", "settings", {}, (answer) => {
            settings = answer.settings
            revision = answer.revision
            drafts = answer.settings.servers.map((server) => ({ id: server.id, serverName: server.name, url: server.url, api: server.api, model: server.model, hasKey: server.hasKey, key: "", removeKey: false }))
        }, () => { settings = null })
    }
    function save(change, serverDrafts) {
        if (settings === null) return
        const all = Object.assign({}, settings, change)
        const useDrafts = serverDrafts === undefined
            ? settings.servers.map((server) => ({ id: server.id, serverName: server.name, url: server.url, api: server.api, model: server.model, hasKey: server.hasKey, key: "", removeKey: false }))
            : serverDrafts
        const servers = useDrafts.map((server) => {
            const value = { id: server.id, name: server.serverName.trim() || server.id, url: server.url.trim(), api: server.api, model: server.model.trim() }
            if (server.key !== "") value.key = server.key
            else if (server.removeKey) value.key = null
            return value
        })
        calls.call("A1.speechToText", "setSettings", {
            settings: { enabled: all.enabled, servers: servers, language: all.language, context: all.context, keepDays: all.keepDays },
            expectedRevision: revision
        }, (answer) => {
            settings = answer.settings
            revision = answer.revision
            if (serverDrafts !== undefined)
                drafts = answer.settings.servers.map((server) => ({ id: server.id, serverName: server.name, url: server.url, api: server.api, model: server.model, hasKey: server.hasKey, key: "", removeKey: false }))
            said = ""
            failed = false
        }, (failure) => { said = failure; failed = true })
    }
    function editServer(index, field, value) {
        const next = drafts.slice()
        const change = field === "serverName" ? { serverName: value } : field === "url" ? { url: value }
            : field === "api" ? { api: value } : field === "model" ? { model: value }
            : field === "removeKey" ? { removeKey: value } : { key: value }
        next[index] = Object.assign({}, next[index], change)
        drafts = next
    }
    function canTest(index) {
        if (settings === null || index >= settings.servers.length) return false
        const draft = drafts[index]
        const saved = settings.servers[index]
        return draft.id === saved.id && draft.serverName === saved.name && draft.url === saved.url
            && draft.api === saved.api && draft.model === saved.model && draft.key === "" && !draft.removeKey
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
    function playAudio(recording) {
        if (audioLoading || !audioReady(recording)) return
        stopAudio()
        audioRequest += 1
        const request = audioRequest
        audioLoading = true
        audioUrl = session.voiceFileUrl()
        fetchAudio(recording, 0, request)
    }
    function fetchAudio(recording, offset, request) {
        calls.call("A1.speechToText", "audio", { recordingId: recording.id, offset: offset }, (answer) => {
            if (request !== audioRequest) return
            if (!session.writeVoiceFileBase64(audioUrl, answer.data, offset > 0)) {
                session.removeVoiceFile(audioUrl)
                audioUrl = ""
                audioLoading = false
                said = "The audio could not be played."
                failed = true
                return
            }
            const length = Voice.byteLength(answer.data)
            if (offset + length < answer.size) {
                fetchAudio(recording, offset + length, request)
                return
            }
            audioLoading = false
            playingId = recording.id
            player.source = audioUrl
            player.play()
        }, (failure) => {
            if (request !== audioRequest) return
            session.removeVoiceFile(audioUrl)
            audioUrl = ""
            audioLoading = false
            said = "The audio could not be played: " + failure
            failed = true
        })
    }
    function stopAudio() {
        const oldUrl = audioUrl
        audioRequest += 1
        audioLoading = false
        playingId = ""
        player.stop()
        if (oldUrl !== "") session.removeVoiceFile(oldUrl)
        audioUrl = ""
    }
    function addServer() {
        if (drafts.length >= 4) return
        const next = drafts.slice()
        next.push({ id: "qt-" + Date.now().toString(36) + Math.floor(Math.random() * 0xFFFFFF).toString(36), serverName: "", url: "", api: "chat-audio", model: "", hasKey: false, key: "", removeKey: false })
        drafts = next
    }
    function removeServer(index) {
        const next = drafts.slice()
        next.splice(index, 1)
        drafts = next
    }
    Component.onCompleted: read()

    spacing: 6
    visible: settings !== null
    Label {
        Layout.topMargin: 16
        text: "Voice input"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    RowLayout {
        Layout.fillWidth: true
        spacing: 12
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 3
            Label { text: "Voice input"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "A microphone in the message box: what you say goes to your own transcription server, and the text comes back into the box. Each part is kept until its text is in, so a failure loses nothing. Alt+V starts it."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        Switch {
            text: "Voice input"
            checked: voice.settings !== null && voice.settings.enabled
            enabled: voice.settings !== null && (voice.settings.enabled || voice.drafts.length > 0)
            onToggled: voice.save({ enabled: checked })
        }
    }
    ColumnLayout {
        Layout.fillWidth: true
        spacing: 5
        Label { text: "Transcription servers"; color: Theme.t1; font.pixelSize: Theme.body }
        Label {
            Layout.fillWidth: true
            text: "Tried in order: the next one when the one before fails. The address ends in /v1."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Repeater {
            model: voice.drafts
            delegate: ColumnLayout {
                id: serverRow
                required property var modelData
                required property int index
                Layout.fillWidth: true
                spacing: 5
                SettingRow.Field {
                    Layout.fillWidth: true
                    text: serverRow.modelData.serverName
                    placeholderText: "Name (my GPU)"
                    Accessible.name: "Name"
                    onTextEdited: voice.editServer(serverRow.index, "serverName", text)
                }
                SettingRow.Field {
                    Layout.fillWidth: true
                    text: serverRow.modelData.url
                    placeholderText: "http://gpu-box:8080/v1"
                    Accessible.name: "Address"
                    onTextEdited: voice.editServer(serverRow.index, "url", text)
                }
                RowLayout {
                    Layout.fillWidth: true
                    Label { text: "API"; color: Theme.t2; font.pixelSize: Theme.small }
                    SettingRow.Segment {
                        text: "Chat with audio (llama.cpp)"
                        picked: serverRow.modelData.api === "chat-audio"
                        onClicked: voice.editServer(serverRow.index, "api", "chat-audio")
                    }
                    SettingRow.Segment {
                        text: "Transcriptions (vLLM, OpenAI)"
                        picked: serverRow.modelData.api === "transcriptions"
                        onClicked: voice.editServer(serverRow.index, "api", "transcriptions")
                    }
                }
                SettingRow.Field {
                    Layout.fillWidth: true
                    text: serverRow.modelData.model
                    placeholderText: "Model (may be empty)"
                    Accessible.name: "Model"
                    onTextEdited: voice.editServer(serverRow.index, "model", text)
                }
                SettingRow.Field {
                    Layout.fillWidth: true
                    text: serverRow.modelData.key
                    echoMode: TextInput.Password
                    placeholderText: serverRow.modelData.hasKey && !serverRow.modelData.removeKey ? "Key kept (type to change)" : "Key (if it needs one)"
                    Accessible.name: "Key"
                    onTextEdited: voice.editServer(serverRow.index, "key", text)
                }
                RowLayout {
                    Layout.fillWidth: true
                    SettingRow.Plain { text: "Test"; enabled: voice.canTest(serverRow.index); ToolTip.visible: hovered; ToolTip.text: "Sends a second of silence"; onClicked: voice.calls.call("A1.speechToText", "test", { serverId: serverRow.modelData.id }, (answer) => { voice.said = answer.ok ? "Works: answered in " + answer.ms + " ms." : "Failed: " + (answer.error || "no answer"); voice.failed = !answer.ok }, (failure) => { voice.said = "Failed: " + failure; voice.failed = true }) }
                    SettingRow.Plain { text: "Remove key"; visible: serverRow.modelData.hasKey && !serverRow.modelData.removeKey; onClicked: voice.editServer(serverRow.index, "removeKey", true) }
                    SettingRow.Plain { text: "Remove"; danger: true; onClicked: voice.removeServer(serverRow.index) }
                }
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            SettingRow.Plain { text: "Add a server"; enabled: voice.drafts.length < 4; onClicked: voice.addServer() }
            SettingRow.Plain { text: "Save servers"; onClicked: voice.save({}, voice.drafts) }
            SettingRow.Plain { text: "Undo changes"; onClicked: voice.read() }
        }
    }
    ColumnLayout {
        Layout.fillWidth: true
        Label {
            Layout.fillWidth: true
            text: "The languages you speak. Text the model hears in another language is taken for sounds (a cough, a sigh) and left out; Any language keeps all of it."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        RowLayout {
            Layout.fillWidth: true
            Label { text: "Language"; color: Theme.t1; font.pixelSize: Theme.body }
            Repeater {
                model: [{ value: "auto", label: "Any language" }, { value: "zh-en", label: "Chinese and English (mixed)" }, { value: "zh", label: "Chinese" }, { value: "en", label: "English" }]
                delegate: SettingRow.Segment {
                    required property var modelData
                    text: modelData.label
                    picked: voice.settings !== null && voice.settings.language === modelData.value
                    onClicked: voice.save({ language: modelData.value })
                }
            }
        }
    }
    ColumnLayout {
        Layout.fillWidth: true
        Label { text: "Words to recognise"; color: Theme.t1; font.pixelSize: Theme.body }
        Label {
            Layout.fillWidth: true
            text: "Names and jargon the server should expect (omp, Kubernetes, Claude). Sent with each part."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        TextArea {
            Layout.fillWidth: true
            Layout.preferredHeight: 60
            text: voice.settings === null ? "" : voice.settings.context
            Accessible.name: "Words to recognise"
            onTextChanged: if (length > 2000) remove(2000, length)
            onActiveFocusChanged: if (!activeFocus && voice.settings !== null && text !== voice.settings.context) voice.save({ context: text })
        }
    }
    RowLayout {
        Layout.fillWidth: true
        Label { Layout.fillWidth: true; text: "Keep recordings for"; color: Theme.t1; font.pixelSize: Theme.body }
        Repeater {
            model: [{ value: 7, label: "7 days" }, { value: 14, label: "14 days" }, { value: 30, label: "30 days" }, { value: 90, label: "90 days" }]
            delegate: SettingRow.Segment {
                required property var modelData
                text: modelData.label
                picked: voice.settings !== null && voice.settings.keepDays === modelData.value
                onClicked: voice.save({ keepDays: modelData.value })
            }
        }
    }
    Label { Layout.fillWidth: true; text: "Each recording's audio and text, on the server."; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
    RowLayout {
        SettingRow.Plain { text: "Recent recordings"; outlined: true; onClicked: { voice.readRecent(); recentDialog.open() } }
    }
    Label {
        Layout.fillWidth: true
        visible: voice.said !== ""
        text: voice.said
        color: voice.failed ? Theme.bad : Theme.t2
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: voice.failed ? Accessible.AlertMessage : Accessible.StatusBar
    }
    AudioOutput { id: audioOutput }
    MediaPlayer {
        id: player
        audioOutput: audioOutput
        onMediaStatusChanged: if (mediaStatus === MediaPlayer.EndOfMedia) voice.stopAudio()
        onErrorOccurred: (error, message) => { voice.said = message; voice.failed = true; voice.stopAudio() }
    }
    Dialog {
        id: recentDialog
        title: "Recent recordings"
        modal: true
        width: Math.min(560, parent.width - 40)
        height: Math.min(560, parent.height - 40)
        anchors.centerIn: Overlay.overlay
        standardButtons: Dialog.Close
        onClosed: voice.stopAudio()
        contentItem: ListView {
            clip: true
            header: Label {
                width: recentDialog.width - 40
                text: "What you said, kept on the server with its audio. A part that couldn't be transcribed keeps its audio for Retry."
                color: Theme.t3
                wrapMode: Text.Wrap
            }
            footer: Label {
                width: recentDialog.width - 40
                visible: voice.recordings.length === 0
                text: "No recordings yet."
                color: Theme.t3
                horizontalAlignment: Text.AlignHCenter
            }
            model: voice.recordings
            delegate: ColumnLayout {
                id: savedRecording
                required property var modelData
                width: ListView.view.width
                readonly property int failedCount: modelData.pieces.filter((piece) => piece.state === "failed").length
                Label {
                    Layout.fillWidth: true
                    text: new Date(savedRecording.modelData.startedAt).toLocaleString() + " · "
                        + Voice.recordingLength(savedRecording.modelData.pieces.reduce((sum, piece) => sum + piece.ms, 0))
                    color: Theme.t3
                    wrapMode: Text.Wrap
                }
                Label {
                    Layout.fillWidth: true
                    text: savedRecording.modelData.text === "" ? "No text yet." : savedRecording.modelData.text
                    color: savedRecording.modelData.text === "" ? Theme.t3 : Theme.t2
                    wrapMode: Text.Wrap
                }
                RowLayout {
                    SettingRow.Plain {
                        text: "Copy"
                        enabled: savedRecording.modelData.text !== ""
                        onClicked: voice.session.copyText(savedRecording.modelData.text)
                    }
                    SettingRow.Plain {
                        text: voice.playingId === savedRecording.modelData.id ? "Stop" : voice.audioLoading ? "Loading…" : "Play"
                        enabled: !voice.audioLoading && voice.audioReady(savedRecording.modelData)
                        onClicked: voice.playingId === savedRecording.modelData.id ? voice.stopAudio() : voice.playAudio(savedRecording.modelData)
                    }
                    SettingRow.Plain {
                        text: "Retry"
                        visible: savedRecording.failedCount > 0
                        onClicked: {
                            for (let i = 0; i < savedRecording.modelData.pieces.length; i++) {
                                const piece = savedRecording.modelData.pieces[i]
                                if (piece.state === "failed")
                                    voice.calls.call("A1.speechToText", "retry", { recordingId: savedRecording.modelData.id, index: piece.index }, () => voice.readRecent(), (failure) => { voice.said = failure; voice.failed = true })
                            }
                        }
                    }
                    SettingRow.Plain {
                        text: voice.deletingId === savedRecording.modelData.id ? "Delete it?" : "Delete"
                        danger: true
                        onClicked: {
                            if (voice.deletingId !== savedRecording.modelData.id) {
                                voice.deletingId = savedRecording.modelData.id
                                return
                            }
                            voice.deletingId = ""
                            voice.calls.call("A1.speechToText", "discard", { recordingId: savedRecording.modelData.id },
                                () => voice.readRecent(), (failure) => { voice.said = failure; voice.failed = true })
                        }
                    }
                }
                Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
            }
        }
    }
}
