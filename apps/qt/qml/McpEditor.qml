import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "mcp.mjs" as M

// Add an MCP server, or edit one, as the web's `McpServerEditor.tsx`: its name, where omp keeps it, how omp reaches it
// (a local command with its arguments, variables and folder, or an address with its headers) and its timeout; or JSON as
// MCP pages publish it, which fills the form. Saved values never reach the page: a variable or header saved before
// says "Saved; type to replace", and keeps its value unless one is typed. The form's logic is `mcp.mjs`.
Popup {
    id: editor
    // A folder is open, so a new server can be kept for it alone.
    property bool hasFolder: false
    // The server edited; null to add one.
    property var editing: null
    property var form: M.emptyForm("user")
    property string view: "form"
    property string problem: ""
    property string note: ""
    property bool busy: false
    readonly property string kept: editing !== null ? editing.scope : form.scope
    // Asks the page to write it (`{name, previousName, scope, config}`); it answers with `saved()` or `refused(why)`.
    signal wantsSave(var change)

    function edit(server) {
        editing = server
        form = server === null ? M.emptyForm("user") : M.formOf(server)
        view = "form"
        jsonField.text = ""
        problem = ""
        note = ""
        busy = false
        open()
    }
    function change(fields) {
        form = M.changed(form, fields)
    }
    function fill() {
        const read = M.formFromJson(jsonField.text, form.scope)
        if (read.problem !== undefined) {
            problem = read.problem
            return
        }
        // An edited server keeps its name and its on or off unless the JSON gives them.
        form = M.changed(read.form, {
            name: read.form.name === "" ? form.name : read.form.name,
            enabled: read.form.enabled === undefined ? form.enabled : read.form.enabled,
        })
        note = read.note === null ? "" : read.note
        problem = ""
        view = "form"
    }
    function save() {
        const made = M.configOf(form)
        if (made.problem !== undefined) {
            problem = made.problem
            return
        }
        busy = true
        problem = ""
        wantsSave({ name: made.name, previousName: editing === null ? null : editing.name, scope: kept, config: made.config })
    }
    function saved() {
        busy = false
        close()
    }
    function refused(why) {
        busy = false
        problem = why
    }

    modal: true
    focus: true
    onOpened: nameField.forceActiveFocus()
    parent: Overlay.overlay
    anchors.centerIn: Overlay.overlay
    width: Math.min(512, Overlay.overlay.width - 32)
    height: Math.min(content.implicitHeight + 32, Math.round(Overlay.overlay.height * 0.9), 832)
    padding: 0
    background: PopSurface {}
    Overlay.modal: Scrim {}

    contentItem: Flickable {
        SmoothScroll {}
        clip: true
        contentWidth: width
        contentHeight: content.implicitHeight + 32
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: AppScrollBar {}
        ColumnLayout {
            id: content
            x: 16
            y: 16
            width: parent.width - 32
            spacing: 16
            DialogTitle { Layout.fillWidth: true; text: editor.editing === null ? "Add an MCP server" : "Edit " + editor.editing.name }
            Label {
                Layout.topMargin: -8
                Layout.fillWidth: true
                text: editor.kept === "user"
                      ? "Kept in your MCP file: every chat in every folder can use it."
                      : "Kept in this folder's MCP file: only chats in this folder use it."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            // Form or JSON, as the web's toggle.
            AppChoices {
                tall: 28
                aside: 10
                choices: [{ id: "form", label: "Form" }, { id: "json", label: "JSON" }]
                current: editor.view
                onPicked: (id) => editor.view = id
                Accessible.name: "Fill it in"
            }

            // JSON as MCP pages publish it.
            ColumnLayout {
                visible: editor.view === "json"
                Layout.fillWidth: true
                spacing: 6
                Label { text: "The server's JSON"; color: Theme.t3; font.pixelSize: Theme.small }
                TextArea {
                    id: jsonField
                    Layout.fillWidth: true
                    Layout.preferredHeight: 180
                    placeholderText: '{\n  "mcpServers": {\n    "github": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-github"]\n    }\n  }\n}'
                    placeholderTextColor: Theme.t3
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.small
                    wrapMode: TextEdit.NoWrap
                    Accessible.name: "The server's JSON"
                    background: Rectangle { radius: Theme.radius(6); color: "transparent"; border.color: Theme.l2 }
                }
                Label {
                    Layout.fillWidth: true
                    text: "As MCP pages publish it: {\"mcpServers\": {\"name\": {…}}}, VS Code's {\"servers\": …}, or one server's own object."
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                }
                SettingRow.Plain {
                    outlined: true
                    text: "Fill the form"
                    enabled: jsonField.text.trim() !== ""
                    onClicked: editor.fill()
                }
            }

            // The form.
            ColumnLayout {
                visible: editor.view === "form"
                Layout.fillWidth: true
                spacing: 12
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 4
                    Caption { text: "Name" }
                    SettingRow.Field {
                        id: nameField
                        Layout.fillWidth: true
                        text: editor.form.name
                        Accessible.name: "Name"
                        onTextEdited: editor.change({ name: text })
                        onAccepted: editor.save()
                    }
                    Hint { text: "Letters, digits, '.', ':', '-', '_' and single spaces." }
                }
                ColumnLayout {
                    visible: editor.editing === null && editor.hasFolder
                    spacing: 0
                    Label { text: "Kept for"; color: Theme.t3; font.pixelSize: Theme.small }
                    Choice { label: "Every folder"; chosen: editor.form.scope === "user"; onPicked: editor.change({ scope: "user" }) }
                    Choice { label: "This folder only"; chosen: editor.form.scope === "project"; onPicked: editor.change({ scope: "project" }) }
                }
                ColumnLayout {
                    spacing: 0
                    Label { text: "How it is reached"; color: Theme.t3; font.pixelSize: Theme.small }
                    Choice { label: "By starting a command"; chosen: editor.form.kind === "stdio"; onPicked: editor.change({ kind: "stdio" }) }
                    Choice { label: "At an address, over HTTP"; chosen: editor.form.kind === "http"; onPicked: editor.change({ kind: "http" }) }
                    Choice { label: "At an address, over SSE (older servers)"; chosen: editor.form.kind === "sse"; onPicked: editor.change({ kind: "sse" }) }
                }
                ColumnLayout {
                    visible: editor.form.kind === "stdio"
                    Layout.fillWidth: true
                    spacing: 12
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Caption { text: "Command" }
                        SettingRow.Field {
                            Layout.fillWidth: true
                            text: editor.form.command
                            placeholderText: "npx"
                            font.family: Theme.mono
                            Accessible.name: "Command"
                            onAccepted: editor.save()
                            onTextEdited: editor.change({ command: text })
                        }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Caption { text: "Arguments" }
                        AppArea {
                            Layout.fillWidth: true
                            Layout.preferredHeight: 64
                            text: editor.form.args
                            placeholderText: "-y\n@modelcontextprotocol/server-github"
                            font.family: Theme.mono
                            wrapMode: TextEdit.NoWrap
                            Accessible.name: "Arguments"
                            onTextChanged: if (text !== editor.form.args) editor.change({ args: text })
                        }
                        Hint { text: "One a line, as the server's page lists them." }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Caption { text: "Environment variables" }
                        Pairs {
                            Layout.fillWidth: true
                            what: "Variable"
                            pairs: editor.form.env
                            onEdited: (next) => editor.change({ env: next })
                        }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Caption { text: "Folder it runs in" }
                        SettingRow.Field {
                            Layout.fillWidth: true
                            text: editor.form.cwd
                            font.family: Theme.mono
                            Accessible.name: "Folder it runs in"
                            onAccepted: editor.save()
                            onTextEdited: editor.change({ cwd: text })
                        }
                        Hint { text: "Empty: the chat's folder." }
                    }
                }
                ColumnLayout {
                    visible: editor.form.kind !== "stdio"
                    Layout.fillWidth: true
                    spacing: 12
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Caption { text: "Address" }
                        SettingRow.Field {
                            Layout.fillWidth: true
                            text: editor.form.url
                            placeholderText: "https://mcp.example.com/mcp"
                            font.family: Theme.mono
                            Accessible.name: "Address"
                            onAccepted: editor.save()
                            onTextEdited: editor.change({ url: text })
                        }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Caption { text: "Headers" }
                        Pairs {
                            Layout.fillWidth: true
                            what: "Header"
                            pairs: editor.form.headers
                            onEdited: (next) => editor.change({ headers: next })
                        }
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 4
                    Caption { text: "Timeout in seconds" }
                    SettingRow.Field {
                        Layout.preferredWidth: 128
                        text: editor.form.timeout
                        inputMethodHints: Qt.ImhFormattedNumbersOnly
                        Accessible.name: "Timeout in seconds"
                        onAccepted: editor.save()
                        onTextEdited: editor.change({ timeout: text })
                    }
                    Hint { text: "Empty: the default." }
                }
            }

            Label {
                visible: editor.note !== ""
                Layout.fillWidth: true
                text: editor.note
                color: Theme.t2
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
                Accessible.role: Accessible.StaticText
            }
            Label {
                visible: editor.problem !== ""
                Layout.fillWidth: true
                text: editor.problem
                color: Theme.bad
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
                Accessible.role: Accessible.AlertMessage
            }
            // The foot, over the dialog's whole width (the web's `DialogFooter`).
            Rectangle {
                Layout.fillWidth: true
                Layout.leftMargin: -16
                Layout.rightMargin: -16
                Layout.bottomMargin: -16
                implicitHeight: 65
                color: Theme.alpha(Theme.l1, 0.5)
                bottomLeftRadius: Theme.radius(12)
                bottomRightRadius: Theme.radius(12)
                Rectangle { width: parent.width; height: 1; color: Theme.l2 }
                RowLayout {
                    anchors.right: parent.right
                    anchors.rightMargin: 16
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 8
                    AppButton { variant: "ghost"; text: "Cancel"; onClicked: editor.close() }
                    AppButton {
                        text: editor.busy ? "Saving…" : editor.editing === null ? "Add" : "Save"
                        enabled: !editor.busy
                        onClicked: editor.save()
                    }
                }
            }
        }
        AppButton {
            x: editor.width - 36
            y: 8
            implicitWidth: 28
            variant: "ghost"
            size: "sm"
            shape: "x"
            Accessible.name: "Close"
            onClicked: editor.close()
        }
    }

    // A field's label above it, and a hint under it.
    component Caption: Label { color: Theme.t3; font.pixelSize: Theme.small }
    component Hint: Label { Layout.fillWidth: true; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }

    // A round choice: a ring, its dot when on (as the question cards').
    component Choice: Item {
        id: choice
        property string label: ""
        property bool chosen: false
        signal picked()
        implicitWidth: choiceRow.implicitWidth + 12
        implicitHeight: Math.max(36, choiceRow.implicitHeight)
        Accessible.role: Accessible.RadioButton
        Accessible.name: label.replace(/ \(.*\)$/, "")
        Accessible.checked: chosen
        TapHandler { onTapped: choice.picked() }
        Row {
            id: choiceRow
            anchors.verticalCenter: parent.verticalCenter
            spacing: 8
            RadioMark { anchors.verticalCenter: parent.verticalCenter; chosen: choice.chosen }
            Label { anchors.verticalCenter: parent.verticalCenter; text: choice.label; color: Theme.t1; font.pixelSize: Theme.px(13) }
        }
    }

    // Environment variables or headers: a name and a hidden value a row; a saved value stays unless typed over.
    component Pairs: ColumnLayout {
        id: pairsBox
        property string what: "Variable"
        property var pairs: []
        signal edited(var next)
        spacing: 6
        function set(index, fields) {
            edited(pairs.map((pair, at) => at === index ? Object.assign({}, pair, fields) : pair))
        }
        Repeater {
            model: pairsBox.pairs.length
            delegate: RowLayout {
                id: pairRow
                required property int index
                readonly property var pair: pairsBox.pairs[index]
                readonly property bool kept: pair !== undefined && pair.savedKey !== null && pair.key === pair.savedKey
                Layout.fillWidth: true
                spacing: 6
                SettingRow.Field {
                    Layout.fillWidth: true
                    Layout.preferredWidth: 3
                    text: pairRow.pair === undefined ? "" : pairRow.pair.key
                    placeholderText: "NAME"
                    font.family: Theme.mono
                    Accessible.name: pairsBox.what + " " + (pairRow.index + 1) + " name"
                    onTextEdited: pairsBox.set(pairRow.index, { key: text })
                }
                SettingRow.Field {
                    Layout.fillWidth: true
                    Layout.preferredWidth: 2
                    text: pairRow.pair === undefined ? "" : pairRow.pair.value
                    echoMode: TextInput.Password
                    placeholderText: pairRow.kept ? "Saved; type to replace" : "Value"
                    font.family: Theme.mono
                    Accessible.name: pairsBox.what + " " + (pairRow.index + 1) + " value"
                    onTextEdited: pairsBox.set(pairRow.index, { value: text })
                }
                SettingRow.Plain {
                    shape: "x"
                    Accessible.name: "Remove " + pairsBox.what.toLowerCase() + " " +
                                     (pairRow.pair === undefined || pairRow.pair.key.trim() === "" ? pairRow.index + 1 : pairRow.pair.key.trim())
                    onClicked: pairsBox.edited(pairsBox.pairs.filter((pair, at) => at !== pairRow.index))
                }
            }
        }
        AppButton {
            size: "sm"
            variant: "ghost"
            words: Theme.t2
            shape: "plus"
            text: pairsBox.what === "Variable" ? "Add a variable" : "Add a header"
            onClicked: pairsBox.edited(pairsBox.pairs.concat([{ key: "", value: "", savedKey: null }]))
        }
    }
}
