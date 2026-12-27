import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "settings.mjs" as S

// omp's Hide Secrets form (the web's `AddSecretDialog.tsx`), shared by the message box and Settings → Providers. A name
// already saved is replaced: the dialog says so before Save, which then reads Replace; opened for one secret
// (`replacing`), its name is filled in and kept.
AppDialog {
    id: dialog
    required property string intro
    /** The saved secret whose value it replaces, or "". */
    property string replacing: ""
    property bool saving: false
    property string problem: ""
    readonly property bool hasInput: nameField.text.trim() !== "" && valueField.text.trim() !== ""
    /** The secret of this name omp keeps already (as omp compares them: whatever the case), or null. */
    readonly property var kept: {
        const list = session.secrets === "" ? undefined : JSON.parse(session.secrets).result
        const name = nameField.text.trim().toLowerCase()
        return (list === undefined ? [] : list.secrets).find((secret) => secret.name.toLowerCase() === name) ?? null
    }
    readonly property PortCalls calls: PortCalls {}
    signal savingStarted()
    signal saved(var secret)

    wide: 448
    footerGap: 12
    title: replacing === "" ? "Add a secret" : "Replace " + replacing
    description: "The AI is shown its placeholder, not the value, and omp puts the value in a command that uses it. " + intro
    onOpened: {
        if (replacing !== "") nameField.text = replacing
        const field = replacing === "" ? nameField : valueField
        field.forceActiveFocus()
    }
    onClosed: {
        nameField.text = ""
        valueField.text = ""
        problem = ""
    }

    function save() {
        if (saving || !hasInput) return
        const name = kept !== null ? kept.name : nameField.text.trim()
        problem = S.secretProblem(name, valueField.text)
        if (problem !== "") return
        saving = true
        savingStarted()
        const args = { name: name, value: valueField.text }
        if (kept !== null) args.replace = true
        calls.call("A1.secretStore", "add", args, (secret) => {
            dialog.saving = false
            dialog.close()
            dialog.saved(secret)
        }, (why) => {
            dialog.saving = false
            dialog.problem = why
        })
    }

    component Small: Label {
        Layout.fillWidth: true
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: 4
        Small { text: "Name" }
        AppField {
            id: nameField
            Layout.fillWidth: true
            readOnly: dialog.replacing !== ""
            placeholderText: "API_KEY"
            Accessible.name: "Name"
            onAccepted: dialog.save()
        }
        Small {
            visible: dialog.kept !== null
            text: (dialog.kept === null ? "" : dialog.kept.name)
                + " is already saved: Replace saves this value in its place, and its placeholder changes with it."
            color: Theme.warn
        }
    }
    ColumnLayout {
        Layout.fillWidth: true
        spacing: 4
        Small { text: "Value" }
        AppField {
            id: valueField
            Layout.fillWidth: true
            echoMode: TextInput.Password
            placeholderText: "Paste it here"
            Accessible.name: "Value"
            onAccepted: dialog.save()
        }
        Small { text: "Kept in omp's secrets file on this server, readable by you only. One line: save a file's contents with omp-app secret add NAME < file." }
    }
    Small {
        visible: dialog.problem !== ""
        text: dialog.problem
        color: Theme.bad
        Accessible.role: Accessible.AlertMessage
    }
    footer: [
        AppButton { variant: "ghost"; text: "Cancel"; onClicked: dialog.close() },
        AppButton {
            text: dialog.saving ? "Saving…" : dialog.kept !== null ? "Replace" : "Save"
            enabled: !dialog.saving && dialog.hasInput
            onClicked: dialog.save()
        }
    ]
}
