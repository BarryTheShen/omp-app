import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// Settings → App → Server, as the web's desktop window (`desktop/ServerSection.tsx`, `WindowServers`): this computer's
// server and every server this computer paired with, each one click away (Open, or "Open now" for the one shown), and
// another server by its address and a one-time code from it, which the window then opens in place of this one. Also on
// the pairing screen (`choiceOnly`, the web's `WindowServerChoice`): only the servers, under "Or open another server".
ColumnLayout {
    id: serverSection
    objectName: "server"
    property string address: ""
    property string code: ""
    property string problem: ""
    /** Only the servers: the pairing screen's way out of a server it cannot use yet. */
    property bool choiceOnly: false
    /** `{current, servers: [{origin, name}]}`, as the server menu reads them. */
    property var servers: null
    function isLocal(origin) { return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$|\/)/.test(origin) }
    function hostOf(origin) { return origin.replace(/^[a-z]+:\/\//, "").replace(/\/+$/, "") }
    readonly property var remote: servers === null ? [] : servers.servers.filter((each) => !isLocal(each.origin))
    readonly property var localKnown: servers === null ? undefined : servers.servers.find((each) => isLocal(each.origin))
    function openServer(origin) {
        problem = ""
        session.switchServer(origin)
    }
    function openLocal() {
        problem = ""
        if (localKnown !== undefined) session.switchServer(localKnown.origin)
        else session.useThisComputer()
    }
    function connect() {
        const typed = address.trim()
        if (typed === "") return
        problem = ""
        if (code.trim() !== "") { session.pairWithCode(typed, code.trim()); return }
        const origin = (typed.indexOf("://") === -1 ? "https://" + typed : typed).replace(/\/+$/, "")
        const known = servers === null ? undefined : servers.servers.find((each) => each.origin === origin)
        if (known !== undefined) session.switchServer(known.origin)
        else problem = "This window has not paired with " + hostOf(origin) + ": type a one-time code from it."
    }
    Connections {
        target: session
        function onServersRead(said) { serverSection.servers = JSON.parse(said) }
        function onStateChanged() { if (session.state === "unpaired") session.readServers() }
    }
    Component.onCompleted: session.readServers()

    spacing: 0
    Label {
        Layout.topMargin: serverSection.choiceOnly ? 0 : 24
        text: serverSection.choiceOnly ? "Or open another server" : "Server"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    // A server (`border-b border-l1 py-3`): its name (with its address under it in mono when it has a name, or the
    // address in mono alone), then Open (outline, sm) or "Open now".
    component ServerRow: ColumnLayout {
        id: serverRow
        property string label: ""
        property string host: ""
        property bool current: false
        property bool mono: false
        signal open()
        Layout.fillWidth: true
        spacing: 0
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 16
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 0
                Label {
                    Layout.fillWidth: true
                    text: serverRow.label
                    color: Theme.t1
                    font.family: serverRow.mono ? Theme.mono : Theme.sans
                    font.pixelSize: serverRow.mono ? Theme.small : Theme.body
                    elide: Text.ElideRight
                }
                Label {
                    visible: serverRow.host !== ""
                    Layout.fillWidth: true
                    text: serverRow.host
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.small
                    elide: Text.ElideRight
                }
            }
            Label { visible: serverRow.current; text: "Open now"; color: Theme.t3; font.pixelSize: Theme.small }
            AppButton {
                visible: !serverRow.current
                variant: "outline"
                size: "sm"
                text: "Open"
                Accessible.name: "Open " + serverRow.label
                enabled: session.state !== "pairing"
                onClicked: serverRow.open()
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
    }
    ServerRow {
        visible: serverSection.servers !== null && (session.localAvailable || serverSection.localKnown !== undefined)
        label: "This computer"
        current: serverSection.isLocal(session.server)
        onOpen: serverSection.openLocal()
    }
    Repeater {
        model: serverSection.remote
        delegate: ServerRow {
            required property var modelData
            label: modelData.name || serverSection.hostOf(modelData.origin)
            mono: !modelData.name
            host: modelData.name ? serverSection.hostOf(modelData.origin) : ""
            current: modelData.origin === session.server
            onOpen: serverSection.openServer(modelData.origin)
        }
    }
    ColumnLayout {
        visible: !serverSection.choiceOnly
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        spacing: 0
        Label { text: "Connect to another server"; color: Theme.t1; font.pixelSize: Theme.body }
        Label {
            Layout.fillWidth: true
            Layout.topMargin: 2
            text: "Type the other computer's address, and a one-time code from it if this window has not paired with it: on that server, the code is in Settings → App → Devices → Pair a new device."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 8
            spacing: 8
            AppField {
                Layout.fillWidth: true
                text: serverSection.address
                placeholderText: "https://omp.example.com"
                font.family: Theme.mono
                font.pixelSize: Theme.small
                inputMethodHints: Qt.ImhUrlCharactersOnly | Qt.ImhNoPredictiveText
                Accessible.name: "Server address"
                onTextEdited: serverSection.address = text
                onAccepted: serverSection.connect()
            }
            AppButton {
                size: "sm"
                text: "Connect"
                enabled: serverSection.address.trim() !== "" && session.state !== "pairing"
                onClicked: serverSection.connect()
            }
        }
        Label { Layout.topMargin: 8; text: "One-time code (optional)"; color: Theme.t2; font.pixelSize: Theme.small }
        AppField {
            Layout.fillWidth: true
            Layout.topMargin: 4
            text: serverSection.code
            placeholderText: "ABCD 1234"
            font.family: Theme.mono
            font.pixelSize: Theme.small
            font.capitalization: Font.AllUppercase
            inputMethodHints: Qt.ImhUppercaseOnly | Qt.ImhNoPredictiveText
            Accessible.name: "One-time code"
            onTextEdited: serverSection.code = text
            onAccepted: serverSection.connect()
        }
    }
    Label {
        readonly property string words: serverSection.problem !== "" ? serverSection.problem
            : session.problem !== "" && session.state === "unpaired" ? session.problem : ""
        visible: words !== ""
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: words
        color: Theme.bad
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
}
