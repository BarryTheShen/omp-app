import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "appwords.mjs" as Words

// Settings → App → Devices, as the web's `Devices.tsx`: the devices waiting to pair (Allow, Deny), the devices paired
// (rename, remove; this one marked), and Pair a new device, a one-time code with its QR code (`A0.devices`). The web
// follows the list's `changed` events; this app has no port subscriptions, so it reads the list again every 3 s while
// the tab shows.
ColumnLayout {
    id: devices
    property var overview: null
    property string problem: ""
    property var code: null
    property string editing: ""
    property string editName: ""
    property string removing: ""
    property real now: Date.now()
    readonly property PortCalls calls: PortCalls {}
    readonly property var qrRows: code === null ? [] : JSON.parse(session.qrRows(Words.pairingLink(code.address, code.code)))

    function read() {
        calls.call("A0.devices", "list", {}, (answer) => {
            devices.overview = answer
            devices.now = Date.now()
        }, (words) => { if (devices.overview === null) devices.problem = "Could not read the devices: " + words })
    }
    function act(method, args) {
        problem = ""
        calls.call("A0.devices", method, args, (answer) => { devices.overview = answer }, (words) => { devices.problem = words })
    }
    function newCode() {
        problem = ""
        calls.call("A0.devices", "newCode", {}, (answer) => { devices.code = answer }, (words) => { devices.problem = words })
    }
    Component.onCompleted: read()
    Timer {
        interval: 3000
        repeat: true
        running: devices.visible && devices.overview !== null
        onTriggered: devices.read()
    }

    spacing: 6
    Label {
        Layout.topMargin: 16
        text: "Devices"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        text: "Each device that opens the app is paired once, and stays paired until you remove it here."
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        visible: devices.overview === null
        Layout.fillWidth: true
        text: devices.problem !== "" ? devices.problem : "Reading the devices…"
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }

    // The devices asking to pair.
    Repeater {
        model: devices.overview === null ? [] : devices.overview.requests
        delegate: RowLayout {
            id: requestRow
            required property var modelData
            readonly property var warning: Words.panelWarning(modelData)
            Layout.fillWidth: true
            spacing: 12
            Accessible.role: Accessible.ListItem
            Accessible.name: modelData.name + " asks to pair, showing " + modelData.code.slice(0, 3) + " " + modelData.code.slice(3)
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                Label {
                    Layout.fillWidth: true
                    textFormat: Text.StyledText
                    text: requestRow.modelData.name.replace(/&/g, "&amp;").replace(/</g, "&lt;") + " asks to pair, showing <b>"
                          + requestRow.modelData.code.slice(0, 3) + " " + requestRow.modelData.code.slice(3) + "</b>"
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
                Label {
                    visible: requestRow.warning !== null
                    Layout.fillWidth: true
                    text: requestRow.warning === null ? "" : requestRow.warning
                    color: Theme.t2
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                }
            }
            SettingRow.Plain { outlined: true; text: "Deny"; onClicked: devices.act("deny", { requestId: requestRow.modelData.id }) }
            SettingRow.Plain { filled: true; text: "Allow"; onClicked: devices.act("allow", { requestId: requestRow.modelData.id }) }
        }
    }

    Label {
        visible: devices.overview !== null && devices.overview.devices.length === 0
        Layout.fillWidth: true
        text: "No device is paired yet. This page was opened with the app's link."
        color: Theme.t3
        font.pixelSize: Theme.body
    }
    // The devices paired.
    Repeater {
        model: devices.overview === null ? [] : devices.overview.devices
        delegate: ColumnLayout {
            id: deviceRow
            required property var modelData
            readonly property bool current: devices.overview !== null && modelData.id === devices.overview.thisDeviceId
            readonly property var inside: Words.panelInside(modelData)
            Layout.fillWidth: true
            spacing: 4
            Accessible.role: Accessible.ListItem
            Accessible.name: modelData.name + (current ? ", this device" : "")
            Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
            RowLayout {
                visible: devices.editing !== deviceRow.modelData.id
                Layout.fillWidth: true
                spacing: 12
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 2
                    RowLayout {
                        spacing: 8
                        Label { text: deviceRow.modelData.name; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight; Layout.maximumWidth: 360 }
                        Label { visible: deviceRow.current; text: "This device"; color: Theme.ok; font.pixelSize: Theme.small }
                    }
                    Label {
                        Layout.fillWidth: true
                        text: (Words.DEVICE_KIND_WORDS[deviceRow.modelData.kind] || deviceRow.modelData.kind) + " · Paired "
                              + new Date(deviceRow.modelData.pairedAt).toLocaleDateString(Qt.locale(), "MMM d, yyyy") + " · "
                              + Words.seenWords(deviceRow.modelData, devices.now)
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                    Label {
                        visible: deviceRow.inside !== null
                        text: deviceRow.inside === null ? "" : "In a panel inside " + deviceRow.inside
                        color: Theme.t3
                        font.pixelSize: Theme.small
                    }
                }
                SettingRow.Plain {
                    text: "Rename"
                    onClicked: {
                        devices.editName = deviceRow.modelData.name
                        devices.editing = deviceRow.modelData.id
                    }
                }
                SettingRow.Plain { danger: true; text: "Remove"; onClicked: devices.removing = deviceRow.modelData.id }
            }
            // Rename: the device's name, at most 60 characters.
            RowLayout {
                visible: devices.editing === deviceRow.modelData.id
                Layout.fillWidth: true
                spacing: 8
                SettingRow.Field {
                    Layout.fillWidth: true
                    text: devices.editName
                    maximumLength: 60
                    Accessible.name: "Device name"
                    onTextEdited: devices.editName = text
                    onAccepted: renameSave.clicked()
                    Keys.onEscapePressed: devices.editing = ""
                }
                SettingRow.Plain {
                    id: renameSave
                    filled: true
                    enabled: devices.editName.trim() !== ""
                    text: "Save"
                    onClicked: {
                        if (!enabled) return
                        devices.act("rename", { deviceId: deviceRow.modelData.id, name: devices.editName.trim() })
                        devices.editing = ""
                    }
                }
                SettingRow.Plain { text: "Cancel"; onClicked: devices.editing = "" }
            }
            // Remove, asked first.
            Rectangle {
                visible: devices.removing === deviceRow.modelData.id
                Layout.fillWidth: true
                implicitHeight: removeColumn.implicitHeight + 20
                radius: Theme.radius(8)
                color: Theme.l1
                border.color: Theme.l2
                Accessible.role: Accessible.Dialog
                Accessible.name: "Remove " + deviceRow.modelData.name + "?"
                ColumnLayout {
                    id: removeColumn
                    x: 10
                    y: 10
                    width: parent.width - 20
                    spacing: 6
                    Label { text: "Remove " + deviceRow.modelData.name + "?"; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium }
                    Label {
                        Layout.fillWidth: true
                        text: deviceRow.current ? "This is the device you are using: its windows close, and it pairs again to come back."
                                                : "Its windows close, and it pairs again to come back."
                        color: Theme.t2
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                    RowLayout {
                        spacing: 8
                        SettingRow.Plain { text: "Cancel"; onClicked: devices.removing = "" }
                        SettingRow.Plain {
                            danger: true
                            text: "Remove"
                            onClicked: {
                                devices.removing = ""
                                devices.act("remove", { deviceId: deviceRow.modelData.id })
                            }
                        }
                    }
                }
            }
        }
    }

    // Pair a new device: a one-time code, and its QR code.
    SettingRow.Plain {
        visible: devices.overview !== null
        Layout.topMargin: 6
        outlined: true
        text: devices.code === null ? "Pair a new device" : "New code"
        onClicked: devices.newCode()
    }
    RowLayout {
        visible: devices.code !== null
        Layout.fillWidth: true
        spacing: 20
        Accessible.role: Accessible.Grouping
        Accessible.name: "One-time code"
        // The QR code: dark modules on white with a quiet zone of two, as the web's.
        Canvas {
            id: qr
            readonly property int modules: devices.qrRows.length
            readonly property int cell: modules === 0 ? 0 : Math.max(2, Math.floor(152 / (modules + 4)))
            implicitWidth: cell * (modules + 4)
            implicitHeight: implicitWidth
            Accessible.role: Accessible.Graphic
            Accessible.name: devices.code === null ? "" : "QR code that opens the app and pairs with code " + Words.formatPairingCode(devices.code.code)
            onModulesChanged: requestPaint()
            Connections {
                target: devices
                function onCodeChanged() { qr.requestPaint() }
            }
            onPaint: {
                const context = getContext("2d")
                context.reset()
                context.fillStyle = "#ffffff"
                context.fillRect(0, 0, width, height)
                context.fillStyle = "#000000"
                const rows = devices.qrRows
                for (let y = 0; y < rows.length; y += 1)
                    for (let x = 0; x < rows[y].length; x += 1)
                        if (rows[y][x] === "1") context.fillRect((x + 2) * cell, (y + 2) * cell, cell, cell)
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 6
            Label {
                text: devices.code === null ? "" : Words.formatPairingCode(devices.code.code)
                color: Theme.t1
                font.family: Theme.mono
                font.pixelSize: Theme.px(24)
                font.letterSpacing: 2
            }
            Label {
                Layout.fillWidth: true
                text: devices.code === null ? "" : "On the new device, open " + devices.code.address + " and enter this code, or scan the QR code."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Label { text: "It works once, for 10 minutes."; color: Theme.t3; font.pixelSize: Theme.small }
        }
    }
    Label {
        visible: devices.problem !== "" && devices.overview !== null
        Layout.fillWidth: true
        text: devices.problem
        color: Theme.bad
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
}
