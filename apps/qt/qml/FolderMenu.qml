import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQml.Models
import "folder.mjs" as Folder

// The sidebar's folder and the choices in its menu (the web's folders/FolderMenu.tsx).
ColumnLayout {
    id: picker
    spacing: 4
    readonly property var home: session.serverHome === "" ? null : session.serverHome
    readonly property PortCalls calls: PortCalls {}
    property var folders: []
    property int listRequest: 0

    Connections {
        target: session
        function onServerChanged() {
            ++picker.listRequest
            picker.folders = []
            menu.close()
            openFolder.close()
        }
    }

    // The web's ghost button (h-8, px-2, gap-2, 13 px medium): as wide as the folder's name, the chevrons right after it.
    PanelButton {
        id: trigger
        Layout.fillWidth: true
        Layout.maximumWidth: implicitWidth
        enabled: session.state === "connected" && session.folder !== ""
        implicitHeight: 32
        leftPadding: 8
        rightPadding: 8
        font.pixelSize: Theme.px(13)
        font.weight: Font.Medium
        text: session.folder === "" ? "omp app" : Folder.folderName(session.folder, picker.home)
        Accessible.name: "Folder: " + Folder.shownFolder(session.folder, picker.home)
        pressedLook: menu.opened
        onClicked: menu.popup(trigger, 0, trigger.height)
        contentItem: RowLayout {
            spacing: 8
            opacity: trigger.enabled ? 1 : 0.5
            readonly property color ink: trigger.hovered || trigger.pressedLook ? Theme.t1 : Theme.t2
            Icon { shape: "folder"; color: parent.ink }
            Label {
                Layout.fillWidth: true
                Layout.maximumWidth: implicitWidth
                text: trigger.text
                textFormat: Text.PlainText
                color: parent.ink
                font.pixelSize: trigger.font.pixelSize
                font.weight: Font.Medium
                elide: Text.ElideRight
            }
            Icon { shape: "chevrons-up-down"; size: 14; color: Theme.t3 }
        }
    }
    Label {
        visible: text !== ""
        Layout.fillWidth: true
        Layout.leftMargin: 8
        Layout.rightMargin: 8
        text: session.folderNotice
        textFormat: Text.PlainText
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }

    Menu {
        id: menu
        width: 288
        height: Math.min(implicitHeight, 320)
        background: Rectangle { radius: Theme.radius(8); color: Theme.card; border.color: Theme.l3 }
        onAboutToShow: {
            const request = ++picker.listRequest
            picker.calls.call("A1.sessionFileStore", "listFolders", { limit: 50 }, (result) => {
                if (request === picker.listRequest) picker.folders = result.folders
            }, () => {
                if (request === picker.listRequest) picker.folders = []
            })
        }
        Label {
            text: "Folders with chats"
            leftPadding: 8
            topPadding: 6
            bottomPadding: 4
            color: Theme.t3
            font.pixelSize: Theme.small
        }
        Instantiator {
            model: session.folder === "" ? [] : Array.from(new Set([session.folder, ...picker.folders]))
            delegate: FolderItem {
                required property string modelData
                text: Folder.folderName(modelData, picker.home)
                detail: Folder.shownFolder(modelData, picker.home)
                shape: modelData === session.folder ? "check" : ""
                onTriggered: session.chooseFolder(modelData)
            }
            onObjectAdded: (index, item) => menu.insertItem(index + 1, item)
            onObjectRemoved: (index, item) => menu.removeItem(item)
        }
        MenuSeparator {}
        FolderItem {
            shape: "folder-open"
            text: "Open a folder…"
            onTriggered: Qt.callLater(openFolder.open)
        }
    }

    component FolderItem: MenuItem {
        id: entry
        property string shape: ""
        property string detail: ""
        Accessible.name: detail === "" ? text : text + ", " + detail
        leftPadding: 8
        rightPadding: 8
        topPadding: 5
        bottomPadding: 5
        indicator: null
        background: Rectangle { radius: Theme.radius(6); color: entry.highlighted ? Theme.l2 : "transparent" }
        contentItem: RowLayout {
            spacing: 8
            Icon { shape: entry.shape; size: 16; Layout.alignment: Qt.AlignTop; color: Theme.t2 }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 0
                Label {
                    Layout.fillWidth: true
                    text: entry.text
                    textFormat: Text.PlainText
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    elide: Text.ElideRight
                }
                Label {
                    visible: text !== ""
                    Layout.fillWidth: true
                    text: entry.detail
                    textFormat: Text.PlainText
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    elide: Text.ElideRight
                }
            }
        }
    }

    Popup {
        id: openFolder
        property string problem: ""
        property bool checking: false
        property int attempt: 0
        modal: true
        focus: true
        parent: Overlay.overlay
        anchors.centerIn: Overlay.overlay
        width: 400
        padding: 20
        background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }
        Overlay.modal: Rectangle { color: "#80000000" }
        onOpened: pathField.forceActiveFocus()
        onAboutToHide: ++attempt
        onClosed: {
            pathField.clear()
            checking = false
            problem = ""
        }

        function submit() {
            if (!openButton.enabled) return
            const parsed = Folder.typedFolder(pathField.text, picker.home)
            if (!parsed.ok) {
                problem = parsed.message
                return
            }
            const request = ++attempt
            checking = true
            problem = ""
            picker.calls.call("A1.hostMetadata", "read", { folder: parsed.folder }, () => {
                if (request !== openFolder.attempt) return
                session.chooseFolder(parsed.folder)
                openFolder.close()
            }, (why) => {
                if (request !== openFolder.attempt) return
                openFolder.problem = why
                openFolder.checking = false
            })
        }

        contentItem: ColumnLayout {
            spacing: 10
            Label {
                text: "Open a folder"
                color: Theme.t1
                font.pixelSize: Theme.px(15)
                font.weight: Font.DemiBold
                Accessible.role: Accessible.Heading
            }
            Label {
                Layout.fillWidth: true
                text: "Its chats show in the sidebar, and New chat starts one there."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 4
                Label { text: "Folder path"; color: Theme.t2; font.pixelSize: Theme.body }
                SettingRow.Field {
                    id: pathField
                    Layout.fillWidth: true
                    Accessible.name: "Folder path"
                    placeholderText: picker.home === null ? "/path/to/project" : "~/path/to/project"
                    font.family: Theme.mono
                    inputMethodHints: Qt.ImhNoPredictiveText
                    onTextChanged: openFolder.problem = ""
                    onAccepted: openFolder.submit()
                }
            }
            Label {
                visible: text !== ""
                Layout.fillWidth: true
                text: openFolder.problem
                textFormat: Text.PlainText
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
                    onClicked: openFolder.close()
                }
                PanelButton {
                    id: openButton
                    text: "Open"
                    primary: true
                    enabled: !openFolder.checking && pathField.text.trim() !== ""
                    onClicked: openFolder.submit()
                }
            }
        }
    }
}
