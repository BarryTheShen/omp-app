import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "appwords.mjs" as Words

// Settings → App → Search by meaning, as the web's `SearchSection.tsx`: on or off; the embedding service's address,
// model and key (kept on the server, never shown again); Test; and how far the index of every chat's talk is, read
// again every 5 s while it is behind (`A0.chatSearch`).
ColumnLayout {
    id: meaning
    objectName: "search-by-meaning"
    property var searchState: null
    property string address: ""
    property string embeddingModel: ""
    property string key: ""
    property bool saving: false
    property string problem: ""
    property var test: null
    property bool testing: false
    readonly property PortCalls calls: PortCalls {}
    readonly property var settings: searchState === null ? undefined : searchState.settings
    readonly property bool changed: settings !== undefined
        && (address.trim() !== settings.address || embeddingModel.trim() !== settings.model || key !== "")

    function save(change, failed) {
        saving = true
        problem = ""
        calls.call("A0.chatSearch", "setSettings", change, (answer) => {
            meaning.searchState = answer
            if (change.key !== undefined) meaning.key = ""
            meaning.saving = false
        }, (words) => {
            meaning.problem = failed + ": " + words
            meaning.saving = false
        })
    }
    function runTest() {
        testing = true
        calls.call("A0.chatSearch", "test", {}, (answer) => {
            meaning.test = answer
            meaning.testing = false
        }, (words) => {
            meaning.test = { ok: false, ms: 0, message: words }
            meaning.testing = false
        })
    }
    Component.onCompleted: calls.call("A0.chatSearch", "state", {}, (answer) => {
        meaning.searchState = answer
        meaning.address = answer.settings.address
        meaning.embeddingModel = answer.settings.model
    }, (words) => { meaning.problem = "Search by meaning could not be read: " + words })
    Timer {
        interval: 5000
        repeat: true
        running: Words.indexFollowing(meaning.searchState) && meaning.visible
        onTriggered: meaning.calls.call("A0.chatSearch", "state", {}, (answer) => { meaning.searchState = answer }, () => {})
    }

    spacing: 0
    Label {
        Layout.topMargin: 24
        text: "Search by meaning"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    ColumnLayout {
        visible: meaning.settings !== undefined
        Layout.fillWidth: true
        spacing: 0
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 16
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                Label { text: "Search chats by meaning"; color: Theme.t1; font.pixelSize: Theme.body }
                Label {
                    Layout.fillWidth: true
                    text: "The sidebar's Search and the palette also find the chats whose talk is closest to your words, not only their titles. What you and omp wrote in each chat is sent to the embedding service below; tool output is not."
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                }
            }
            AppSwitch {
                on: meaning.settings !== undefined && meaning.settings.enabled
                enabled: meaning.settings !== undefined && !meaning.saving
                         && (meaning.settings.enabled || (meaning.settings.address !== "" && meaning.settings.model !== ""))
                Accessible.name: "Search chats by meaning"
                onToggled: meaning.save({ enabled: checked }, "The switch was not saved")
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            spacing: 8
            Label { text: "Address (an OpenAI-style /embeddings service)"; color: Theme.t2; font.pixelSize: Theme.small }
            AppField {
                enters: saveService
                Layout.fillWidth: true
                text: meaning.address
                placeholderText: "https://embed.example.com/v1"
                inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoPredictiveText
                Accessible.name: "Address (an OpenAI-style /embeddings service)"
                onTextEdited: meaning.address = text
            }
            Label { text: "Model"; color: Theme.t2; font.pixelSize: Theme.small }
            AppField {
                enters: saveService
                Layout.fillWidth: true
                text: meaning.embeddingModel
                placeholderText: "qwen3-embedding-0.6b"
                inputMethodHints: Qt.ImhNoPredictiveText
                Accessible.name: "Model"
                onTextEdited: meaning.embeddingModel = text
            }
            Label {
                text: "Key " + (meaning.settings !== undefined && meaning.settings.hasKey ? "(one is kept; type a new one to replace it)" : "(if the service asks for one)")
                color: Theme.t2
                font.pixelSize: Theme.small
            }
            AppField {
                enters: saveService
                Layout.fillWidth: true
                text: meaning.key
                echoMode: TextInput.Password
                inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhHiddenText
                placeholderText: meaning.settings !== undefined && meaning.settings.hasKey ? "••••••••" : ""
                Accessible.name: "Key"
                onTextEdited: meaning.key = text
            }
            Flow {
                Layout.fillWidth: true
                Layout.topMargin: 4
                spacing: 8
                AppButton {
                    id: saveService
                    size: "sm"
                    variant: "secondary"
                    enabled: !meaning.saving && meaning.changed
                    text: "Save"
                    onClicked: {
                        const change = { address: meaning.address.trim(), model: meaning.embeddingModel.trim() }
                        if (meaning.key !== "") change.key = meaning.key
                        meaning.save(change, "The service was not saved")
                    }
                }
                AppButton {
                    size: "sm"
                    variant: "ghost"
                    enabled: !meaning.testing && meaning.settings !== undefined && meaning.settings.address !== "" && meaning.settings.model !== ""
                    text: meaning.testing ? "Testing…" : "Test"
                    onClicked: meaning.runTest()
                }
                AppButton {
                    size: "sm"
                    variant: "ghost"
                    visible: meaning.settings !== undefined && meaning.settings.hasKey
                    enabled: !meaning.saving
                    text: "Remove the key"
                    onClicked: meaning.save({ key: "" }, "The key was not removed")
                }
            }
        }
        Label {
            visible: meaning.test !== null && !meaning.testing
            Layout.fillWidth: true
            text: meaning.test === null ? "" : Words.testWords(meaning.test)
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.StatusBar
        }
        Label {
            visible: meaning.settings !== undefined && meaning.settings.enabled
            Layout.fillWidth: true
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            text: meaning.searchState === null ? "" : Words.indexWords(meaning.searchState.status)
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.StatusBar
        }
    }
    Label {
        visible: meaning.problem !== ""
        Layout.fillWidth: true
        Layout.topMargin: 4
        Layout.bottomMargin: 4
        text: meaning.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
}
