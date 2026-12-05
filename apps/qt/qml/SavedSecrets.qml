import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "settings.mjs" as S

// omp's saved secrets in Settings → Providers, as the web page's (`SavedSecrets.tsx`, `AddSecretDialog.tsx`): each by
// name, with the placeholder a chat's AI sees in its place; Copy, Show, Copy placeholder and Remove; Add a secret. The
// list follows every change from anywhere (`session.secrets`); a value leaves the server only to this page, one at a
// time (`session.portCall` on `A1.secretStore` `reveal`), to be copied or shown.
ColumnLayout {
    id: secrets
    spacing: 4
    readonly property var read: session.secrets === "" ? null : JSON.parse(session.secrets)
    readonly property var list: read !== null && read.result !== undefined ? read.result : null
    // The values shown, by name: only on this page, until hidden or the page closes.
    property var shown: ({})
    property var removing: null
    property string done: ""
    property string problem: ""
    readonly property PortCalls calls: PortCalls {}

    // Sends a change or a read of `A1.secretStore`; `then` gets the answer and says what was done, `fail` (or the line
    // under the list) why not.
    function act(action, args, then, fail) {
        done = ""
        problem = ""
        calls.call("A1.secretStore", action, args, (result) => { secrets.done = then(result) },
                   fail === undefined ? (why) => { secrets.problem = why } : fail)
    }
    function hide(name) {
        const next = Object.assign({}, shown)
        delete next[name]
        shown = next
    }
    // The clipboard, through a text field of its own (Qt Quick has no clipboard type).
    TextEdit { id: clipboard; visible: false }
    function copyText(text) {
        clipboard.text = text
        clipboard.selectAll()
        clipboard.copy()
        clipboard.text = ""
    }

    RowLayout {
        Layout.topMargin: 18
        Layout.fillWidth: true
        Label {
            Layout.fillWidth: true
            text: "Secrets"
            color: Theme.t3
            font.pixelSize: Theme.small
            font.weight: Font.Medium
            Accessible.role: Accessible.Heading
        }
        SettingRow.Plain {
            outlined: true
            shape: "plus"
            text: "Add a secret"
            onClicked: addPopup.open()
        }
    }
    Label {
        Layout.fillWidth: true
        text: "Keys and passwords the AI is shown only as placeholders: omp puts the value in a command that uses it. Also in a chat's message box (the key button) and with omp-app secret in a terminal."
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Label {
        visible: secrets.list !== null && !secrets.list.hidden
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: "Hide Secrets (under Privacy, below) is off, so chats see secrets as they are. Adding a secret turns it on."
        color: Theme.warn
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Label {
        visible: secrets.list === null
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: secrets.read !== null && secrets.read.problem !== undefined ? secrets.read.problem : "Reading omp's secrets…"
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        visible: secrets.list !== null && secrets.list.secrets.length === 0
        Layout.topMargin: 4
        text: "No secrets saved yet."
        color: Theme.t3
        font.pixelSize: Theme.body
    }
    Repeater {
        model: secrets.list === null ? [] : secrets.list.secrets
        delegate: ColumnLayout {
            id: row
            required property var modelData
            readonly property string value: secrets.shown[modelData.name] === undefined ? "" : secrets.shown[modelData.name]
            readonly property bool open: secrets.shown[modelData.name] !== undefined
            Layout.fillWidth: true
            spacing: 6
            Accessible.role: Accessible.ListItem
            Accessible.name: modelData.name
            RowLayout {
                Layout.topMargin: 8
                Layout.fillWidth: true
                spacing: 10
                Icon { Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; shape: "key-round"; size: 16; color: Theme.t3 }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 2
                    RowLayout {
                        spacing: 8
                        Label { text: row.modelData.name; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium; elide: Text.ElideRight }
                        Label { text: row.modelData.length + " characters"; color: Theme.t3; font.pixelSize: Theme.small }
                    }
                    Label {
                        Layout.fillWidth: true
                        text: row.modelData.placeholder !== null ? row.modelData.placeholder : "omp does not hide this value"
                        color: Theme.t3
                        font.family: row.modelData.placeholder !== null ? Theme.mono : ""
                        font.pixelSize: Theme.small
                        elide: Text.ElideRight
                    }
                    TextEdit {
                        visible: row.open
                        Layout.fillWidth: true
                        readOnly: true
                        selectByMouse: true
                        text: row.value
                        color: Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Theme.small
                        wrapMode: TextEdit.WrapAnywhere
                        Accessible.name: row.modelData.name + "'s value"
                    }
                }
            }
            Flow {
                Layout.fillWidth: true
                Layout.leftMargin: 26
                spacing: 4
                SettingRow.Plain {
                    text: "Copy"
                    onClicked: secrets.act("reveal", { name: row.modelData.name }, (revealed) => {
                        secrets.copyText(revealed.value)
                        return row.modelData.name + " copied."
                    })
                }
                SettingRow.Plain {
                    text: row.open ? "Hide" : "Show"
                    onClicked: {
                        if (row.open) {
                            secrets.hide(row.modelData.name)
                            return
                        }
                        const name = row.modelData.name
                        secrets.act("reveal", { name: name }, (revealed) => {
                            const next = Object.assign({}, secrets.shown)
                            next[name] = revealed.value
                            secrets.shown = next
                            return name + " is shown here, and nowhere else."
                        })
                    }
                }
                SettingRow.Plain {
                    visible: row.modelData.placeholder !== null
                    text: "Copy placeholder"
                    onClicked: {
                        secrets.copyText(row.modelData.placeholder)
                        secrets.problem = ""
                        secrets.done = row.modelData.name + "'s placeholder copied: paste it into a message."
                    }
                }
                SettingRow.Plain {
                    danger: true
                    text: "Remove"
                    onClicked: {
                        secrets.removing = row.modelData
                        removePopup.open()
                    }
                }
            }
            Rectangle { Layout.fillWidth: true; Layout.topMargin: 4; implicitHeight: 1; color: Theme.l1 }
        }
    }
    Label {
        visible: text !== ""
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: secrets.list === null ? "" : S.otherSecretsWords(secrets.list)
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Label {
        visible: secrets.done !== ""
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: secrets.done
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.StaticText
    }
    Label {
        visible: secrets.problem !== ""
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: secrets.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }

    // Add a secret: its name and its value, typed or pasted into a hidden field. A value left unsaved is not kept.
    Popup {
        id: addPopup
        property bool saving: false
        property string problem: ""
        modal: true
        focus: true
        parent: Overlay.overlay
        anchors.centerIn: Overlay.overlay
        width: 420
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
            const name = nameField.text.trim()
            const wrong = S.secretProblem(nameField.text, valueField.text)
            if (wrong !== "") {
                problem = wrong
                return
            }
            saving = true
            problem = ""
            secrets.act("add", { name: name, value: valueField.text }, (saved) => {
                addPopup.saving = false
                addPopup.close()
                return saved.name + " saved. A chat's AI sees it as " + saved.placeholder + "."
            }, (why) => {
                // A refused save stays in the dialog, with omp's words.
                addPopup.saving = false
                addPopup.problem = why
            })
        }
        contentItem: ColumnLayout {
            spacing: 10
            Label { text: "Add a secret"; color: Theme.t1; font.pixelSize: Theme.px(15); font.weight: Font.DemiBold }
            Label {
                Layout.fillWidth: true
                text: "The AI is shown its placeholder, not the value, and omp puts the value in a command that uses it. Its placeholder is listed here."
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
                onAccepted: addPopup.save()
            }
            Label { text: "Value"; color: Theme.t3; font.pixelSize: Theme.small }
            SettingRow.Field {
                id: valueField
                Layout.fillWidth: true
                echoMode: TextInput.Password
                placeholderText: "Paste it here"
                Accessible.name: "Value"
                onAccepted: addPopup.save()
            }
            Label {
                Layout.fillWidth: true
                text: "Kept in omp's secrets file on this server, readable by you only. One line: save a file's contents with omp-app secret add NAME < file."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            Label {
                visible: addPopup.problem !== ""
                Layout.fillWidth: true
                text: addPopup.problem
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
                    outlined: true
                    onClicked: addPopup.close()
                }
                PanelButton {
                    text: addPopup.saving ? "Saving…" : "Save"
                    primary: true
                    enabled: !addPopup.saving && nameField.text.trim() !== "" && valueField.text.trim() !== ""
                    onClicked: addPopup.save()
                }
            }
        }
    }

    // Remove: omp drops it from its secrets file, after a yes.
    Popup {
        id: removePopup
        modal: true
        focus: true
        parent: Overlay.overlay
        anchors.centerIn: Overlay.overlay
        width: 400
        padding: 20
        background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }
        Overlay.modal: Rectangle { color: "#80000000" }
        onClosed: secrets.removing = null
        contentItem: ColumnLayout {
            spacing: 10
            Label {
                text: "Remove " + (secrets.removing === null ? "" : secrets.removing.name) + "?"
                color: Theme.t1
                font.pixelSize: Theme.px(15)
                font.weight: Font.DemiBold
            }
            Label {
                Layout.fillWidth: true
                text: "omp drops it from its secrets file: chats see the value as it is again wherever it shows, and its placeholder stops working. To have it back, add it again."
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                PanelButton {
                    text: "Cancel"
                    outlined: true
                    onClicked: removePopup.close()
                }
                PanelButton {
                    text: "Remove"
                    danger: true
                    onClicked: {
                        const gone = secrets.removing
                        removePopup.close()
                        if (gone === null) return
                        secrets.hide(gone.name)
                        secrets.act("remove", { name: gone.name }, () => gone.name + " removed.")
                    }
                }
            }
        }
    }
}
