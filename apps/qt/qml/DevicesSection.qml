import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "appwords.mjs" as Words
import "pressed.mjs" as Pressed
import "vendor/authority.mjs" as Q

// Settings → App → Devices, as the web's `Devices.tsx`: the devices waiting to pair (Allow, Deny), the devices paired
// (rename, remove; this one marked), and Pair a new device, a code to scan or to type (`ShowCode`; on a server without
// `host.shown-codes` a one-time code with its QR code). The web follows the list's `changed` events; this app has no port
// subscriptions, so it reads the list again every 3 s while the tab shows.
ColumnLayout {
    id: devices
    objectName: "devices"
    property var overview: null
    property bool older: false
    property string problem: ""
    /** What each paired device runs, read as the list is opened; none from a server that does not keep it. */
    property var runs: []
    /** What a device runs (`Words.runsWords`), null for one that has not said: this app says it of itself. */
    function runsOf(id) {
        if (overview !== null && id === overview.thisDeviceId && session.appVersion !== "")
            return { runs: session.appVersion, newer: session.appUpdate === "" ? null : { edition: session.appUpdate, by: "update" } }
        return runs.find((one) => one.deviceId === id) ?? null
    }
    /**
     * The ids of the devices whose words count as your own (`A0.devices.vouched`), read as the number of devices changes;
     * null while that is not known, and where no device is paired: the server's own page is yours then.
     */
    property var counting: null
    readonly property int known: overview === null ? -1 : overview.devices.length
    onKnownChanged: {
        if (known >= 0 && session.serverCan.includes("host.quotes"))
            calls.call("A0.devices", "vouched", {}, (answer) => { devices.counting = answer.mark === null ? null : answer.devices }, () => {})
    }
    /** This device counts itself: only one that does can say of another that it is yours. */
    readonly property bool vouches: counting !== null && overview !== null && counting.includes(overview.thisDeviceId)
    /** Those said to be yours, from the press on. */
    readonly property var said: Pressed.pressesOf(session.presses, "devices of yours").map((press) => press.on)
    function counts(device) {
        return counting === null || device.kind === "browser-relay" || counting.includes(device.id) || said.includes(device.id)
    }
    function vouchFor(id) {
        problem = ""
        calls.press({ kind: "devices of yours", on: id, makes: { counts: true }, steps: [["A0.devices", "vouchFor", { deviceId: id }]] },
                    (answer) => { devices.counting = answer.devices }, (words) => { devices.problem = words })
    }
    /** A new device is being paired; put out of sight, that is over. */
    property bool pairing: false
    readonly property bool seen: visible && Window.visibility !== Window.Hidden && Window.visibility !== Window.Minimized
    onSeenChanged: if (!seen) pairing = false
    /** The one-time code of an older server. */
    property var code: null
    property string editing: ""
    property string editName: ""
    property string removing: ""
    property real now: Date.now()
    readonly property PortCalls calls: PortCalls {}
    readonly property AskedFrom from: AskedFrom { calls: devices.calls; requests: devices.requests }

    function read() {
        calls.call("A0.devices", "list", {}, (answer) => {
            devices.overview = answer
            devices.older = false
            devices.now = Date.now()
        }, (words) => {
            if (words.indexOf("not_found") !== -1) {
                devices.older = true
                devices.problem = ""
            } else if (devices.overview === null) {
                devices.problem = "Could not read the devices: " + words
            }
        })
    }
    /** The devices and the requests with what was pressed since: a request answered and a device removed are gone. */
    readonly property var presses: Pressed.pressesOf(session.presses, "devices")
    readonly property var paired: overview === null ? [] : Pressed.pressedItems(overview.devices, presses)
    readonly property var requests: overview === null ? [] : Pressed.pressedItems(overview.requests, presses)
    /** A request's answer is on its way, or just in: the next one moved up to where its buttons were, and waits. */
    readonly property bool answering: presses.some((press) => press.makes.gone === true)
    function act(on, makes, method, args) {
        problem = ""
        calls.press({ kind: "devices", on: on, makes: makes, steps: [["A0.devices", method, args]] },
                    (answer) => { devices.overview = answer }, (words) => { devices.problem = words })
    }
    function pairNew() {
        problem = ""
        if (pairing || session.serverCan.includes("host.shown-codes")) {
            code = null
            pairing = !pairing
            return
        }
        calls.call("A0.devices", "newCode", {}, (answer) => { devices.code = answer }, (words) => { devices.problem = words })
    }
    /** The server says which version each runs; the list is whole without it. The page may be open before the app is connected. */
    readonly property bool versioned: session.serverCan.includes("host.device-versions")
    onVersionedChanged: readRuns()
    function readRuns() {
        if (versioned) calls.call("A0.devices", "versions", {}, (answer) => { devices.runs = answer.devices }, () => {})
    }
    Component.onCompleted: read()
    Timer {
        interval: 3000
        repeat: true
        running: devices.visible && devices.overview !== null
        onTriggered: devices.read()
    }

    spacing: 0
    Label {
        Layout.topMargin: 24
        text: "Devices"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: "Each device that opens the app is paired once, and stays paired until you remove it here."
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        visible: devices.older || devices.overview === null
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        text: devices.older ? "This app server cannot pair devices yet; it needs an update."
                              : (devices.problem !== "" ? devices.problem : "Reading the devices…")
                              WaitProbe { name: "settings: devices"; screen: "settings"; waiting: !devices.older && devices.problem === "" && devices.overview === null }
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }

    ColumnLayout {
        visible: devices.overview !== null && !devices.older
        Layout.fillWidth: true
        spacing: 0
        ColumnLayout {
            visible: devices.requests.length > 0
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 0
            Repeater {
                model: devices.requests
                delegate: ColumnLayout {
                    id: requestItem
                    required property var modelData
                    readonly property var warning: Words.panelWarning(modelData)
                    readonly property var from: devices.from.words(modelData.id)
                    Layout.fillWidth: true
                    spacing: 0
                    RowLayout {
                        Layout.fillWidth: true
                        Layout.topMargin: 12
                        Layout.bottomMargin: 12
                        spacing: 12
                        Accessible.role: Accessible.ListItem
                        Accessible.name: requestItem.modelData.name + " asks to pair, showing " + requestItem.modelData.code.slice(0, 3) + " " + requestItem.modelData.code.slice(3)
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 2
                            Label {
                                Layout.fillWidth: true
                                textFormat: Text.StyledText
                                text: requestItem.modelData.name.replace(/&/g, "&amp;").replace(/</g, "&lt;") + " asks to pair, showing <b>"
                                      + requestItem.modelData.code.slice(0, 3) + " " + requestItem.modelData.code.slice(3) + "</b>"
                                color: Theme.t1
                                font.pixelSize: Theme.body
                                wrapMode: Text.Wrap
                            }
                            Label {
                                visible: requestItem.from !== null
                                Layout.fillWidth: true
                                text: requestItem.from ?? ""
                                color: Theme.t2
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
                            }
                            Label {
                                visible: requestItem.warning !== null
                                Layout.fillWidth: true
                                text: requestItem.warning === null ? "" : requestItem.warning
                                color: Theme.t2
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
                            }
                        }
                        AppButton { size: "sm"; variant: "outline"; text: "Deny"; enabled: !devices.answering; onClicked: devices.act(requestItem.modelData.id, { gone: true }, "deny", { requestId: requestItem.modelData.id }) }
                        AppButton { size: "sm"; variant: "default"; text: "Allow"; enabled: !devices.answering; onClicked: devices.act(requestItem.modelData.id, { gone: true }, "allow", { requestId: requestItem.modelData.id }) }
                    }
                    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
                }
            }
        }
        Label {
            visible: devices.overview !== null && devices.paired.length === 0
            Layout.fillWidth: true
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            text: "No device is paired yet. This page was opened with the app's link."
            color: Theme.t3
            font.pixelSize: Theme.body
        }
        ColumnLayout {
            visible: devices.paired.length > 0
            Layout.fillWidth: true
            Layout.topMargin: 4
            spacing: 0
            Repeater {
                model: devices.paired
                delegate: ColumnLayout {
                    id: deviceRow
                    required property var modelData
                    readonly property bool current: devices.overview !== null && modelData.id === devices.overview.thisDeviceId
                    readonly property var inside: Words.panelInside(modelData)
                    readonly property var runs: devices.runsOf(modelData.id)
                    Layout.fillWidth: true
                    spacing: 0
                    Accessible.role: Accessible.ListItem
                    Accessible.name: modelData.name + (current ? ", this device" : "")
                    RowLayout {
                        visible: devices.editing !== deviceRow.modelData.id
                        Layout.fillWidth: true
                        Layout.topMargin: 12
                        Layout.bottomMargin: 12
                        spacing: 12
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 2
                            RowLayout {
                                spacing: 8
                                Label {
                                    Layout.fillWidth: true
                                    text: deviceRow.modelData.name
                                    color: Theme.t1
                                    font.pixelSize: Theme.body
                                    elide: Text.ElideRight
                                }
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
                                Layout.fillWidth: true
                                text: deviceRow.inside === null ? "" : "In a panel inside " + deviceRow.inside
                                color: Theme.t3
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
                            }
                            Label {
                                visible: deviceRow.runs !== null
                                Layout.fillWidth: true
                                text: deviceRow.runs === null ? "" : Words.runsWords(deviceRow.runs)
                                color: deviceRow.runs !== null && deviceRow.runs.newer === null ? Theme.t3 : Theme.t2
                                font.pixelSize: Theme.small
                                wrapMode: Text.Wrap
                            }
                            // Beside its words where there is room, else under them.
                            Flow {
                                id: notCounted
                                visible: !devices.counts(deviceRow.modelData)
                                Layout.fillWidth: true
                                Layout.topMargin: 2
                                spacing: 8
                                Label {
                                    width: Math.min(implicitWidth, notCounted.width)
                                    height: Math.max(implicitHeight, isMine.visible ? isMine.implicitHeight : 0)
                                    verticalAlignment: Text.AlignVCenter
                                    text: devices.vouches ? Q.NOT_COUNTED.here : Q.NOT_COUNTED.elsewhere
                                    color: Theme.t2
                                    font.pixelSize: Theme.small
                                    wrapMode: Text.Wrap
                                }
                                AppButton {
                                    id: isMine
                                    visible: devices.vouches
                                    size: "xs"
                                    variant: "outline"
                                    text: "It is mine"
                                    onClicked: devices.vouchFor(deviceRow.modelData.id)
                                }
                            }
                        }
                        AppButton {
                            size: "sm"
                            variant: "ghost"
                            text: "Rename"
                            onClicked: {
                                devices.editName = deviceRow.modelData.name
                                devices.editing = deviceRow.modelData.id
                            }
                        }
                        AppButton {
                            size: "sm"
                            variant: "ghost"
                            text: "Remove"
                            onClicked: {
                                devices.removing = deviceRow.modelData.id
                                removeAlert.open()
                            }
                        }
                    }
                    RowLayout {
                        visible: devices.editing === deviceRow.modelData.id
                        Layout.fillWidth: true
                        Layout.topMargin: 12
                        Layout.bottomMargin: 12
                        spacing: 8
                        AppField {
                            Layout.fillWidth: true
                            text: devices.editName
                            maximumLength: 60
                            Accessible.name: "Device name"
                            onTextEdited: devices.editName = text
                            onAccepted: renameSave.clicked()
                            Keys.onEscapePressed: devices.editing = ""
                        }
                        AppButton {
                            id: renameSave
                            size: "sm"
                            variant: "default"
                            enabled: devices.editName.trim() !== ""
                            text: "Save"
                            onClicked: {
                                if (!enabled) return
                                const name = devices.editName.trim()
                                devices.editing = ""
                                devices.act(deviceRow.modelData.id, { fields: { name: name } }, "rename", { deviceId: deviceRow.modelData.id, name: name })
                            }
                        }
                        AppButton { size: "sm"; variant: "ghost"; text: "Cancel"; onClicked: devices.editing = "" }
                    }
                    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
                    AppAlert {
                        id: removeAlert
                        title: "Remove " + deviceRow.modelData.name + "?"
                        words: deviceRow.current ? "This is the device you are using: its windows close, and it pairs again to come back."
                                                       : "Its windows close, and it pairs again to come back."
                        action: "Remove"
                        danger: true
                        onAccepted: {
                            devices.removing = ""
                            // Its row goes at once, and this question with it: once that is closed.
                            const id = deviceRow.modelData.id
                            Qt.callLater(() => devices.act(id, { gone: true }, "remove", { deviceId: id }))
                        }
                        onClosed: if (devices.removing === deviceRow.modelData.id) devices.removing = ""
                    }
                }
            }
        }
        AppButton {
            visible: devices.overview !== null
            objectName: "pair-new-device"
            Layout.topMargin: 12
            size: "sm"
            variant: "outline"
            text: devices.pairing ? "Close" : devices.code === null ? "Pair a new device" : "New code"
            onClicked: devices.pairNew()
        }
        ShowCode {
            Layout.fillWidth: true
            Layout.topMargin: 12
            calls: devices.calls
            open: devices.pairing
        }
        RowLayout {
            visible: devices.code !== null
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 20
            Accessible.role: Accessible.Grouping
            Accessible.name: "One-time code"
            QrPicture {
                link: devices.code === null ? "" : Words.pairingLink(devices.code.address, devices.code.code)
                Accessible.name: devices.code === null ? "" : "QR code that opens the app and pairs with code " + Words.formatPairingCode(devices.code.code)
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 6
                Label {
                    text: devices.code === null ? "" : Words.formatPairingCode(devices.code.code)
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Math.round(24 * Theme.rem)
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
    }
    Label {
        visible: devices.problem !== "" && devices.overview !== null
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: devices.problem
        color: Theme.bad
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
}
