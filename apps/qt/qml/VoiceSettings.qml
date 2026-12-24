import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtMultimedia
import app.omp.desktop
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
    property var testResults: ({})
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
    function serversChanged() {
        if (settings === null || drafts.length !== settings.servers.length) return true
        for (let i = 0; i < drafts.length; i++) {
            const draft = drafts[i]
            const saved = settings.servers[i]
            if (draft.id !== saved.id || draft.serverName !== saved.name || draft.url !== saved.url
                || draft.api !== saved.api || draft.model !== saved.model || draft.key !== "" || draft.removeKey)
                return true
        }
        return false
    }
    function setTestResult(id, result) {
        const next = Object.assign({}, testResults)
        next[id] = result
        testResults = next
    }
    function testServer(id) {
        setTestResult(id, "testing")
        calls.call("A1.speechToText", "test", { serverId: id },
            (answer) => setTestResult(id, answer.ok ? { ok: true, ms: answer.ms } : { ok: false, error: answer.error || "no answer" }),
            (failure) => setTestResult(id, { ok: false, error: failure }))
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
        }, (failure) => { said = failure; failed = true; voiceSwitch.follow() })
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
        return !serversChanged() && index < drafts.length && testResults[drafts[index].id] !== "testing"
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

    spacing: 0
    visible: settings !== null
    Label {
        Layout.topMargin: 24
        text: "Voice input"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    RowLayout {
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        spacing: 16
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { text: "Voice input"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "A microphone in the message box: what you say goes to your own transcription server, and the text comes back into the box. Each part is kept until its text is in, so a failure loses nothing. Alt+V starts it."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        AppSwitch {
            id: voiceSwitch
            Accessible.name: "Voice input"
            on: voice.settings !== null && voice.settings.enabled
            enabled: voice.settings !== null && (voice.settings.enabled || voice.drafts.length > 0)
            onToggled: voice.save({ enabled: checked })
        }
    }
    ColumnLayout {
        Layout.fillWidth: true
        Layout.topMargin: 8
        Layout.bottomMargin: 8
        spacing: 2
        Label { text: "Transcription servers"; color: Theme.t1; font.pixelSize: Theme.body }
        Label {
            Layout.fillWidth: true
            text: "Tried in order: the next one when the one before fails. The address ends in /v1."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.topMargin: 8
            spacing: 8
            Repeater {
                model: voice.drafts
                delegate: Rectangle {
                    id: serverCard
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    implicitHeight: cardContent.implicitHeight + 20
                    radius: Theme.radius(8)
                    color: "transparent"
                    border.color: Theme.l2
                    GridLayout {
                        id: cardContent
                        anchors.fill: parent
                        anchors.margins: 10
                        columns: width >= 640 ? 2 : 1
                        columnSpacing: 8
                        rowSpacing: 8
                        AppField {
                            Layout.fillWidth: true
                            text: serverCard.modelData.serverName
                            placeholderText: "Name (my GPU)"
                            Accessible.name: "Name"
                            onTextEdited: voice.editServer(serverCard.index, "serverName", text)
                        }
                        AppField {
                            Layout.fillWidth: true
                            text: serverCard.modelData.url
                            placeholderText: "http://gpu-box:8080/v1"
                            Accessible.name: "Address"
                            onTextEdited: voice.editServer(serverCard.index, "url", text)
                        }
                        AppSelect {
                            Layout.fillWidth: true
                            Layout.minimumWidth: 160
                            Accessible.name: "API"
                            model: ["Chat with audio (llama.cpp)", "Transcriptions (vLLM, OpenAI)"]
                            currentIndex: serverCard.modelData.api === "transcriptions" ? 1 : 0
                            onActivated: (index) => voice.editServer(serverCard.index, "api", index === 1 ? "transcriptions" : "chat-audio")
                        }
                        AppField {
                            Layout.fillWidth: true
                            text: serverCard.modelData.model
                            placeholderText: "Model (may be empty)"
                            Accessible.name: "Model"
                            onTextEdited: voice.editServer(serverCard.index, "model", text)
                        }
                        AppField {
                            Layout.fillWidth: true
                            text: serverCard.modelData.key
                            echoMode: TextInput.Password
                            placeholderText: serverCard.modelData.hasKey && !serverCard.modelData.removeKey ? "Key kept (type to change)" : "Key (if it needs one)"
                            Accessible.name: "Key"
                            onTextEdited: voice.editServer(serverCard.index, "key", text)
                        }
                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 6
                            AppButton {
                                size: "sm"
                                variant: "outline"
                                text: voice.testResults[serverCard.modelData.id] === "testing" ? "Testing…" : "Test"
                                enabled: voice.canTest(serverCard.index)
                                ToolTip.visible: hovered
                                ToolTip.delay: Theme.tipDelay
                                ToolTip.text: voice.serversChanged() ? "Save first" : "Sends a second of silence"
                                onClicked: voice.testServer(serverCard.modelData.id)
                            }
                            AppButton {
                                size: "sm"
                                variant: "ghost"
                                text: "Remove key"
                                visible: serverCard.modelData.hasKey && !serverCard.modelData.removeKey
                                onClicked: voice.editServer(serverCard.index, "removeKey", true)
                            }
                            AppButton {
                                size: "sm"
                                variant: "ghost"
                                shape: "trash"
                                Accessible.name: "Remove " + (serverCard.modelData.serverName || "server " + (serverCard.index + 1))
                                Layout.alignment: Qt.AlignRight
                                onClicked: voice.removeServer(serverCard.index)
                            }
                        }
                        Label {
                            Layout.fillWidth: true
                            Layout.columnSpan: cardContent.columns
                            visible: voice.testResults[serverCard.modelData.id] !== undefined && voice.testResults[serverCard.modelData.id] !== "testing"
                            text: {
                                const result = voice.testResults[serverCard.modelData.id]
                                if (result === undefined || result === "testing") return ""
                                return result.ok ? "Works: answered in " + result.ms + " ms." : "Failed: " + (result.error || "no answer")
                            }
                            color: {
                                const result = voice.testResults[serverCard.modelData.id]
                                return result !== undefined && result.ok ? Theme.ok : Theme.bad
                            }
                            font.pixelSize: Theme.small
                        }
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 4
            spacing: 8
            AppButton {
                size: "sm"
                variant: "outline"
                shape: "plus"
                text: "Add a server"
                enabled: voice.drafts.length < 4
                onClicked: voice.addServer()
            }
            AppButton {
                size: "sm"
                text: "Save servers"
                visible: voice.serversChanged()
                onClicked: voice.save({}, voice.drafts)
            }
            AppButton {
                size: "sm"
                variant: "ghost"
                text: "Undo changes"
                visible: voice.serversChanged()
                onClicked: voice.read()
            }
        }
    }
    RowLayout {
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        spacing: 16
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { text: "Language"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "The languages you speak. Text the model hears in another language is taken for sounds (a cough, a sigh) and left out; Any language keeps all of it."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        AppSelect {
            Layout.minimumWidth: 160
            Accessible.name: "Language"
            textRole: "label"
            model: [{ value: "auto", label: "Any language" }, { value: "zh-en", label: "Chinese and English (mixed)" }, { value: "zh", label: "Chinese" }, { value: "en", label: "English" }]
            // Before the settings are read the pickers show their first choice (they were a TypeError on null).
            currentIndex: voice.settings === null ? 0 : Math.max(0, ["auto", "zh-en", "zh", "en"].indexOf(voice.settings.language))
            onActivated: (index) => voice.save({ language: ["auto", "zh-en", "zh", "en"][index] })
        }
    }
    ColumnLayout {
        Layout.fillWidth: true
        Layout.topMargin: 8
        Layout.bottomMargin: 8
        spacing: 2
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
            Layout.topMargin: 6
            Layout.preferredHeight: 50
            text: voice.settings === null ? "" : voice.settings.context
            Accessible.name: "Words to recognise"
            color: Theme.t1
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
            selectByMouse: true
            background: Rectangle {
                radius: Theme.radius(6)
                color: "transparent"
                border.width: parent.activeFocus ? 2 : 1
                border.color: parent.activeFocus ? Theme.faded(Theme.accent, 0.6) : Theme.l2
            }
            onTextChanged: if (length > 2000) remove(2000, length)
            onActiveFocusChanged: if (!activeFocus && voice.settings !== null && text !== voice.settings.context) voice.save({ context: text })
        }
    }
    RowLayout {
        Layout.fillWidth: true
        Layout.topMargin: 18
        Layout.bottomMargin: 12
        spacing: 16
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { text: "Keep recordings for"; color: Theme.t1; font.pixelSize: Theme.body }
            Label { Layout.fillWidth: true; text: "Each recording's audio and text, on the server."; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
        }
        AppSelect {
            Layout.minimumWidth: 160
            Accessible.name: "Keep recordings for"
            textRole: "label"
            model: [{ value: "7", label: "7 days" }, { value: "14", label: "14 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]
            currentIndex: voice.settings === null ? 1 : Math.max(0, ["7", "14", "30", "90"].indexOf(String(voice.settings.keepDays)))
            onActivated: (index) => voice.save({ keepDays: Number(["7", "14", "30", "90"][index]) })
        }
    }
    RowLayout {
        AppButton { size: "sm"; variant: "outline"; text: "Recent recordings"; onClicked: { voice.readRecent(); recentDialog.open() } }
    }
    Rectangle { Layout.fillWidth: true; Layout.topMargin: 12; implicitHeight: 1; color: Theme.l1 }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: voice.said === "" ? 0 : 8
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
    // The app's own dialog (as the web's): a plain Dialog was white on the dark theme (live test, 2026-12-10).
    AppDialog {
        id: recentDialog
        title: "Recent recordings"
        description: "What you said, kept on the server with its audio. A part that couldn't be transcribed keeps its audio for Retry."
        wide: 560
        onClosed: voice.stopAudio()
        footer: [
            Item { Layout.fillWidth: true },
            AppButton { size: "sm"; variant: "outline"; text: "Close"; onClicked: recentDialog.close() }
        ]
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
                id: savedRecording
                required property var modelData
                width: ListView.view.width
                readonly property int failedCount: modelData.pieces.filter((piece) => piece.state === "failed").length
                Label {
                    Layout.fillWidth: true
                    text: Voice.recordedAt(savedRecording.modelData.startedAt) + " · "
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
