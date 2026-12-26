import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "folder.mjs" as Folder

// Opens any folder of the server's computer: walked to from the one shown, or typed, whose list follows what is typed (the
// web's `folders/OpenFolder.tsx`). The server is asked for it before it is chosen.
AppDialog {
    id: dialog
    property var home: null
    /** The folder it begins at. */
    property string start: ""
    /** What is done with the one chosen. */
    property string action: "Open"
    signal chosen(string folder)
    /** Takes the chosen one itself, `(folder, done, failed)`: the dialog stays until it is `done`, and says why it `failed`. */
    property var take: null

    title: "Open a folder"
    description: "Its chats show in the sidebar, and New chat starts one there."
    footerGap: 12

    /** The folder walked to, and what is read of each: its folders' names, or `{problem}`. */
    property string at: ""
    property var read: ({})
    readonly property var typed: at === "" ? { folder: "", part: "" } : Folder.readTyped(field.text, at, home)
    readonly property string folder: typed.folder
    readonly property var said: read[folder]
    readonly property var names: said === undefined || said.problem !== undefined ? [] : said.names
    readonly property var fit: Folder.fitting(names, typed.part)
    readonly property var target: at === "" ? { ok: false, message: "" } : Folder.opened(field.text, at, home, names)
    /** The most folders shown of one: more are found by typing part of a name. */
    readonly property int most: 200
    property string problem: ""
    property bool checking: false
    property int attempt: 0

    PortCalls { id: calls }
    onFolderChanged: look()
    onAboutToShow: {
        at = start
        look()
    }
    onOpened: field.forceActiveFocus()
    onAboutToHide: ++attempt
    onClosed: {
        field.clear()
        at = ""
        read = {}
        checking = false
        problem = ""
    }
    function look() {
        if (folder === "") return
        const one = folder
        slow.restart()
        const keep = (what) => {
            if (at === "") return
            const all = Object.assign({}, read)
            all[one] = what
            read = all
        }
        calls.fresh("A1.workspaceFiles", "list", { folder: one, showIgnored: false },
            (result) => keep({ names: Folder.folderNames(result.entries) }), (why) => keep({ problem: why }))
    }
    function go(folder) {
        problem = ""
        at = folder
        field.clear()
        field.forceActiveFocus()
    }
    function submit() {
        if (checking) return
        const wanted = target
        if (!wanted.ok) {
            problem = wanted.message
            return
        }
        const request = ++attempt
        checking = true
        problem = ""
        const refused = (why) => {
            if (request !== dialog.attempt) return
            dialog.problem = why
            dialog.checking = false
        }
        calls.fresh("A1.hostMetadata", "read", { folder: wanted.folder }, () => {
            if (request !== dialog.attempt) return
            if (dialog.take !== null) return dialog.take(wanted.folder, () => { if (request === dialog.attempt) dialog.close() }, refused)
            dialog.chosen(wanted.folder)
            dialog.close()
        }, refused)
    }
    /** Said once a list takes long: most are there at once. */
    Timer { id: slow; interval: 1000 }

    Item {
        objectName: "open-folder"
        Layout.fillWidth: true
        implicitHeight: parts.implicitHeight
        ColumnLayout {
            id: parts
            width: parent.width
            spacing: 12
            AppField {
                id: field
                Layout.fillWidth: true
                line: Theme.l2
                Accessible.name: "Folder path"
                placeholderText: "Part of a name, or a path"
                font.family: text === "" ? Theme.sans : Theme.mono
                inputMethodHints: Qt.ImhNoPredictiveText
                onTextChanged: dialog.problem = ""
                onAccepted: dialog.submit()
            }
            Flickable {
                Layout.fillWidth: true
                Layout.topMargin: -4
                Layout.bottomMargin: -4
                implicitHeight: way.implicitHeight
                contentWidth: way.implicitWidth
                contentHeight: height
                clip: contentWidth > width
                flickableDirection: Flickable.HorizontalFlick
                boundsBehavior: Flickable.StopAtBounds
                // A long way shows its end.
                onContentWidthChanged: contentX = Math.max(0, contentWidth - width)
                Accessible.role: Accessible.Grouping
                Accessible.name: "The folders above"
                Row {
                    id: way
                    Repeater {
                        id: steps
                        model: dialog.folder === "" ? [] : Folder.wayTo(dialog.folder, dialog.home)
                        delegate: Row {
                            id: step
                            required property var modelData
                            required property int index
                            Icon { visible: step.index > 0; anchors.verticalCenter: parent.verticalCenter; shape: "chevron-right"; size: 12; color: Theme.t3 }
                            AppButton {
                                variant: "ghost"
                                size: "xs"
                                leftPadding: 7
                                text: step.modelData.name
                                words: step.index === steps.count - 1 ? Theme.t1 : Theme.t3
                                onClicked: dialog.go(step.modelData.folder)
                            }
                        }
                    }
                }
            }
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: 256
                radius: Theme.radius(8)
                color: "transparent"
                border.color: Theme.l1
                ListView {
                    id: list
                    anchors.fill: parent
                    anchors.margins: 5
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    ScrollBar.vertical: AppScrollBar {}
                    readonly property var up: dialog.folder === "" ? null : Folder.above(dialog.folder)
                    model: (up === null ? [] : [""]).concat(dialog.fit.slice(0, dialog.most))
                    Accessible.role: Accessible.List
                    Accessible.name: "Folders in it"
                    delegate: FolderRow {}
                    footer: Label {
                        width: list.width
                        height: text === "" ? 0 : implicitHeight
                        padding: 6
                        leftPadding: 8
                        rightPadding: 8
                        text: dialog.said === undefined ? (slow.running ? "" : "Reading the folder…")
                            : dialog.said.problem !== undefined ? dialog.said.problem
                            : dialog.fit.length > dialog.most ? "And " + (dialog.fit.length - dialog.most) + " more: type part of the name."
                            : dialog.fit.length > 0 ? ""
                            : field.text.trim() === "" ? "No folders in it." : "No folder here has that in its name."
                        textFormat: Text.PlainText
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                }
            }
            Label {
                visible: text !== ""
                Layout.fillWidth: true
                text: dialog.problem
                textFormat: Text.PlainText
                color: Theme.bad
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
                Accessible.role: Accessible.AlertMessage
            }
        }
    }
    footer: [
        AppButton { id: cancels; variant: "outline"; text: "Cancel"; onClicked: dialog.close() },
        AppButton {
            Layout.maximumWidth: dialog.width - 40 - cancels.width
            text: dialog.action + (dialog.target.ok ? " " + Folder.folderName(dialog.target.folder, dialog.home) : "")
            enabled: !dialog.checking
            ToolTip.visible: hovered && dialog.target.ok
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: dialog.target.ok ? Folder.shownFolder(dialog.target.folder, dialog.home) : ""
            onClicked: dialog.submit()
        }
    ]

    /** A folder in the one shown, or the way up (""). */
    component FolderRow: AbstractButton {
        id: row
        required property string modelData
        readonly property bool goesUp: modelData === ""
        width: ListView.view.width
        implicitHeight: 28
        leftPadding: 8
        rightPadding: 8
        Accessible.name: goesUp ? "The folder above" : modelData
        onClicked: dialog.go(goesUp ? list.up : Folder.inside(dialog.folder, modelData))
        background: Rectangle { radius: Theme.radius(7); color: row.hovered || row.visualFocus ? Theme.l1 : "transparent" }
        contentItem: RowLayout {
            spacing: 4
            Icon { shape: row.goesUp ? "corner-left-up" : "folder"; size: 14; color: Theme.t3 }
            Label {
                Layout.fillWidth: true
                text: row.Accessible.name
                textFormat: Text.PlainText
                color: row.goesUp || row.modelData.startsWith(".") ? Theme.t3 : Theme.t1
                font.pixelSize: Theme.control
                elide: Text.ElideRight
            }
        }
    }
}
