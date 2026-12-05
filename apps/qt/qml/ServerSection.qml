import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Settings → App → Server, as the web's desktop window (`desktop/ServerSection.tsx`) for this app, which keeps one
// server: the one it is connected to, this computer's own server where it can serve the app, and another server by
// its address and a one-time code from it, which this window then opens in place of this one (the pairing screen's
// `pairWithCode`).
ColumnLayout {
    id: serverSection
    property string address: ""
    property string code: ""
    readonly property string host: session.server.replace(/^https?:\/\//, "").replace(/\/+$/, "")
    readonly property bool local: /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host)

    spacing: 6
    Label {
        Layout.topMargin: 16
        text: "Server"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    RowLayout {
        Layout.fillWidth: true
        spacing: 12
        Label {
            Layout.fillWidth: true
            text: serverSection.local ? "Connected to this computer's server." : "Connected to " + serverSection.host
            color: Theme.t1
            font.pixelSize: Theme.body
            elide: Text.ElideMiddle
        }
        SettingRow.Plain {
            visible: session.localAvailable && !serverSection.local
            outlined: true
            text: "Use this computer's server"
            onClicked: session.useThisComputer()
        }
    }
    Label { Layout.topMargin: 4; text: "Connect to another server"; color: Theme.t1; font.pixelSize: Theme.body }
    Label {
        Layout.fillWidth: true
        text: "Type the other computer's address and a one-time code from it: on that server, the code is in Settings → App → Devices → Pair a new device. This window then opens that server instead of this one."
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    RowLayout {
        Layout.fillWidth: true
        spacing: 8
        SettingRow.Field {
            Layout.fillWidth: true
            text: serverSection.address
            placeholderText: "https://omp.example.com"
            inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoPredictiveText
            Accessible.name: "Server address"
            onTextEdited: serverSection.address = text
        }
        SettingRow.Field {
            implicitWidth: 132
            text: serverSection.code
            placeholderText: "ABCD 1234"
            font.family: Theme.mono
            inputMethodHints: Qt.ImhUppercaseOnly | Qt.ImhNoPredictiveText
            Accessible.name: "One-time code"
            onTextEdited: serverSection.code = text
            onAccepted: connectButton.clicked()
        }
        SettingRow.Plain {
            id: connectButton
            filled: true
            enabled: serverSection.address.trim() !== "" && serverSection.code.trim() !== "" && session.state !== "pairing"
            text: "Connect"
            onClicked: if (enabled) session.pairWithCode(serverSection.address.trim(), serverSection.code)
        }
    }
    Label {
        visible: session.problem !== "" && session.state === "unpaired"
        Layout.fillWidth: true
        text: session.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
}
