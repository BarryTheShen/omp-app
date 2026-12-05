import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "settings.mjs" as S

// omp's Hide Secrets form, shared by the message box and Settings → Providers.
Popup {
    id: dialog
    required property string intro
    property bool settingsEntry: false
    property bool saving: false
    property string problem: ""
    readonly property bool hasInput: nameField.text.trim() !== "" && valueField.text.trim() !== ""
    readonly property PortCalls calls: PortCalls {}
    signal savingStarted()
    signal saved(var secret)

    modal: true
    focus: true
    parent: Overlay.overlay
    anchors.centerIn: Overlay.overlay
    width: parent ? Math.min(420, parent.width - 32) : 420
    padding: 20
    background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }
    Overlay.modal: Rectangle { color: "#80000000" }
    onOpened: nameField.forceActiveFocus()
    onClosed: {
        nameField.text = ""
        valueField.text = ""
        problem = ""
    }

    function save() {
        if (saving || (!settingsEntry && !hasInput)) return
        const name = nameField.text.trim()
        problem = S.secretProblem(name, valueField.text, !settingsEntry)
        if (problem !== "") return
        saving = true
        savingStarted()
        calls.call("A1.secretStore", "add", { name: name, value: valueField.text }, (secret) => {
            dialog.saving = false
            dialog.close()
            dialog.saved(secret)
        }, (why) => {
            dialog.saving = false
            dialog.problem = why
        })
    }

    contentItem: ColumnLayout {
        spacing: 10
        Accessible.role: Accessible.Dialog
        Accessible.name: "Add a secret"
        Label { text: "Add a secret"; color: Theme.t1; font.pixelSize: Theme.px(15); font.weight: Font.DemiBold }
        Label {
            Layout.fillWidth: true
            text: "The AI is shown its placeholder, not the value, and omp puts the value in a command that uses it. " + dialog.intro
            color: Theme.t2
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        Label { text: "Name"; color: Theme.t3; font.pixelSize: Theme.small }
        SettingRow.Field {
            id: nameField
            Layout.fillWidth: true
            placeholderText: "API_KEY"
            Accessible.name: "Name"
            onAccepted: dialog.save()
        }
        Label { text: "Value"; color: Theme.t3; font.pixelSize: Theme.small }
        SettingRow.Field {
            id: valueField
            Layout.fillWidth: true
            echoMode: TextInput.Password
            placeholderText: "Paste it here"
            Accessible.name: "Value"
            onAccepted: dialog.save()
        }
        Label {
            Layout.fillWidth: true
            text: "Kept in omp's secrets file on this server, readable by you only. One line: save a file's contents with omp-app secret add NAME < file."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            visible: dialog.problem !== ""
            Layout.fillWidth: true
            text: dialog.problem
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }
        RowLayout {
            Layout.alignment: Qt.AlignRight
            spacing: 8
            PanelButton {
                text: "Cancel"
                outlined: dialog.settingsEntry
                onClicked: dialog.close()
            }
            PanelButton {
                text: dialog.saving ? "Saving…" : "Save"
                primary: true
                enabled: !dialog.saving && dialog.hasInput
                onClicked: dialog.save()
            }
        }
    }
}
