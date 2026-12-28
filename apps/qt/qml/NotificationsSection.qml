import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "appwords.mjs" as Words

// Settings → App → Notifications, as the web's (`push/PushSection.tsx`, `push/BarkSection.tsx`) in its desktop window:
// this app shows its own notifications while its window is in the background; the devices the server sends pushes to
// (each can be removed); and Bark, the server every notification also goes to for an iPhone app without
// notifications of its own (`A0.push`). The keys are sent once and never shown again.
ColumnLayout {
    id: notifications
    property var devices: []
    property var bark: undefined
    property string server: "https://api.day.app"
    property string deviceKey: ""
    property string encryptionKey: ""
    property bool busy: false
    property string said: ""
    property bool failed: false
    readonly property PortCalls calls: PortCalls {}

    function readDevices() {
        calls.call("A0.push", "devices", {}, (answer) => { notifications.devices = answer.devices }, () => {})
    }
    function act(method, args, then) {
        busy = true
        said = ""
        calls.call("A0.push", method, args, (answer) => {
            notifications.busy = false
            notifications.failed = false
            then(answer)
        }, (words) => {
            notifications.busy = false
            notifications.failed = true
            notifications.said = words
        })
    }
    Component.onCompleted: {
        readDevices()
        calls.call("A0.push", "bark", {}, (answer) => { notifications.bark = answer }, () => {})
    }

    spacing: 0
    Label {
        Layout.topMargin: 24
        text: "Notifications"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: "This desktop app shows its own notifications while its window is in the background."
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    // The devices that get the server's pushes.
    Repeater {
        model: notifications.devices
        delegate: RowLayout {
            id: pushRow
            required property var modelData
            Layout.fillWidth: true
            spacing: 12
            Accessible.role: Accessible.ListItem
            Accessible.name: modelData.device
            Label { Layout.fillWidth: true; text: pushRow.modelData.device; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight }
            SettingRow.Plain {
                text: "Remove"
                enabled: !notifications.busy
                onClicked: notifications.act("unsubscribe", { id: pushRow.modelData.id }, (answer) => { notifications.devices = answer.devices })
            }
        }
    }

    // Bark: hidden until the server answers.
    ColumnLayout {
        visible: notifications.bark !== undefined
        Layout.fillWidth: true
        Layout.topMargin: 12
        spacing: 0
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
        Label { Layout.topMargin: 12; text: "Bark"; color: Theme.t1; font.pixelSize: Theme.body }
        Label {
            Layout.fillWidth: true
            Layout.topMargin: 2
            text: Words.BARK_INTRO
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        // Set: where notifications also go, a test, Remove.
        RowLayout {
            visible: notifications.bark !== undefined && notifications.bark !== null
            Layout.fillWidth: true
            Layout.topMargin: 8
            spacing: 8
            Label {
                Layout.fillWidth: true
                text: notifications.bark ? Words.barkSetWords(notifications.bark) : ""
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            SettingRow.Plain {
                outlined: true
                enabled: !notifications.busy
                text: "Send a test"
                onClicked: notifications.act("test", {}, (answer) => { notifications.said = Words.barkTestWords(answer) })
            }
            SettingRow.Plain {
                danger: true
                enabled: !notifications.busy
                text: "Remove"
                onClicked: notifications.act("removeBark", {}, (answer) => {
                    notifications.bark = answer
                    notifications.said = "Notifications no longer go to Bark."
                })
            }
        }
        // Not set: its server, device key and encryption key.
        ColumnLayout {
            visible: notifications.bark === null
            Layout.fillWidth: true
            Layout.topMargin: 8
            spacing: 8
            Label { text: "Bark server"; color: Theme.t2; font.pixelSize: Theme.small }
            AppField {
                enters: saveBark
                Layout.fillWidth: true
                text: notifications.server === "https://api.day.app" ? "" : notifications.server
                placeholderText: "https://api.day.app"
                inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoPredictiveText
                Accessible.name: "Bark server"
                onTextEdited: notifications.server = text === "" ? "https://api.day.app" : text
            }
            Label { text: "Device key"; color: Theme.t2; font.pixelSize: Theme.small }
            AppField {
                enters: saveBark
                Layout.fillWidth: true
                text: notifications.deviceKey
                echoMode: TextInput.Password
                inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhHiddenText
                Accessible.name: "Device key"
                onTextEdited: notifications.deviceKey = text
            }
            Label {
                Layout.fillWidth: true
                text: "Encryption key (if set in the Bark app: AES-CBC, 16, 24 or 32 characters)"
                color: Theme.t2
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            AppField {
                enters: saveBark
                Layout.fillWidth: true
                text: notifications.encryptionKey
                echoMode: TextInput.Password
                inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText | Qt.ImhHiddenText
                Accessible.name: "Encryption key"
                onTextEdited: notifications.encryptionKey = text
            }
            SettingRow.Plain {
                id: saveBark
                outlined: true
                enabled: !notifications.busy && notifications.server.trim() !== "" && notifications.deviceKey.trim() !== ""
                text: "Save"
                onClicked: {
                    const server = notifications.server.trim()
                    const key = notifications.deviceKey.trim()
                    const problem = Words.barkProblem(server, key, notifications.encryptionKey)
                    if (problem !== null) {
                        notifications.failed = true
                        notifications.said = problem
                        return
                    }
                    const args = { server: server, deviceKey: key }
                    if (notifications.encryptionKey !== "") args.encryptionKey = notifications.encryptionKey
                    notifications.act("setBark", args, (answer) => {
                        notifications.bark = answer
                        notifications.deviceKey = ""
                        notifications.encryptionKey = ""
                    })
                }
            }
        }
    }
    Label {
        visible: notifications.said !== ""
        Layout.fillWidth: true
        text: notifications.said
        color: notifications.failed ? Theme.bad : Theme.t2
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: notifications.failed ? Accessible.AlertMessage : Accessible.StatusBar
    }
}
