import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Settings → App → Sharing, as the web's `SharingSection.tsx`: whether a service a chat starts on a port is shared with
// the paired devices by itself (`A0.shares` settings, kept by the server for every device). Hidden until the server
// answers, so a server without it shows nothing.
ColumnLayout {
    id: sharing
    property var autoShare: null
    property bool saving: false
    property string problem: ""
    readonly property PortCalls calls: PortCalls {}

    Component.onCompleted: calls.call("A0.shares", "settings", {}, (answer) => { sharing.autoShare = answer.autoShare }, () => {})

    visible: autoShare !== null
    spacing: 0
    Label {
        Layout.topMargin: 24
        text: "Sharing"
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
            Label { text: "Share services that chats start"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "A service a chat starts on a port it chose, such as a development server, is shared with your paired devices once it has run for 5 seconds. Turned off, it is only listed in the Ports panel, where it can still be shared by hand. Services shared already stay shared."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        AppSwitch {
            checked: sharing.autoShare === true
            enabled: !sharing.saving
            Accessible.name: "Share services that chats start"
            onToggled: {
                const wanted = checked
                sharing.saving = true
                sharing.problem = ""
                sharing.calls.call("A0.shares", "setSettings", { autoShare: wanted }, (answer) => {
                    sharing.autoShare = answer.autoShare
                    sharing.saving = false
                }, (words) => {
                    sharing.problem = "The switch was not saved: " + words
                    sharing.saving = false
                    checked = sharing.autoShare === true
                })
            }
        }
    }
    Label {
        visible: sharing.problem !== ""
        Layout.fillWidth: true
        Layout.bottomMargin: 8
        text: sharing.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
}
