import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "keys.mjs" as KeyTable

// The window's server in the chat list's foot, where the connection line was (the web desktop window's `ServerMenu`):
// the link's dot, which server the window shows and the link's word; a click (or Ctrl+Shift+S) opens the menu of this
// computer's server and every server this computer paired with, by the name given to it, each with whether it answers
// now; picking another moves the window there. Add a server pairs with another in one step; Manage servers names or
// forgets them; Reconnect now is the connection line's own click, kept here.
ColumnLayout {
    id: serverMenu
    /** `{current, servers: [{origin, name}]}` from the session's keyring, read again each time the menu opens. */
    property var servers: null
    /** Whether each server answered as the menu opened: origin → true/false (missing while it is checked). */
    property var reach: ({})
    property string problem: ""
    spacing: 0

    readonly property string connectionWords: session.state === "connected" ? "Connected"
        : session.state === "connecting" || session.state === "starting" ? "Connecting…"
        : session.state === "reconnecting" ? "Reconnecting…" : "Disconnected"
    readonly property color dotColour: session.state === "connected" ? Theme.okBase
        : session.state === "disconnected" || session.state === "unpaired" ? Theme.badBase : Theme.warnBase
    function hostOf(origin) { return origin.replace(/^[a-z]+:\/\//, "") }
    function isLocal(origin) { return /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$|\/)/.test(origin) }
    function labelOf(origin) {
        if (origin === "" || isLocal(origin)) return "This computer"
        const known = servers === null ? undefined : servers.servers.find((each) => each.origin === origin)
        return known !== undefined && known.name ? known.name : hostOf(origin)
    }
    readonly property string name: session.server === "" ? "" : labelOf(session.server)
    readonly property var remote: servers === null ? [] : servers.servers.filter((each) => !isLocal(each.origin))
    readonly property var localKnown: servers === null ? undefined : servers.servers.find((each) => isLocal(each.origin))

    function openAdd() { opened(); addServer.open() }
    function openLocal() {
        if (localKnown !== undefined) session.switchServer(localKnown.origin)
        else session.useThisComputer()
    }
    function opened() {
        problem = ""
        reach = ({})
        session.readServers()
    }
    function popup() {
        opened()
        menu.popup(trigger, 0, -menu.implicitHeight - 4)
    }
    // Another server than the one shown (picked here, or paired with in Add a server): the window opens again on it,
    // every part read fresh from that server.
    property string shownServer: ""
    Connections {
        target: session
        function onServerChanged() {
            if (serverMenu.shownServer !== "" && session.server !== "" && session.server !== serverMenu.shownServer)
                Windows.reopen(serverMenu.Window.window)
            serverMenu.shownServer = session.server
        }
        function onServersRead(said) {
            serverMenu.servers = JSON.parse(said)
            for (const each of serverMenu.servers.servers)
                if (each.origin !== session.server && !serverMenu.isLocal(each.origin)) session.checkServer(each.origin)
        }
        function onServerChecked(origin, answers) {
            const next = Object.assign({}, serverMenu.reach)
            next[origin] = answers
            serverMenu.reach = next
        }
    }
    Component.onCompleted: { shownServer = session.server; session.readServers() }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("servers").hotkey)
        onActivated: serverMenu.popup()
    }

    // The line: a ghost `sm` button the list's width (h-7, px-2, gap-1.5), its words in 12 px t3.
    ToolButton {
        id: trigger
        Layout.fillWidth: true
        implicitHeight: 28
        leftPadding: 8
        rightPadding: 8
        Accessible.name: "Server: " + (serverMenu.name || "this window's") + ". Connection: " + serverMenu.connectionWords
        onClicked: serverMenu.popup()
        contentItem: RowLayout {
            spacing: 6
            Rectangle { implicitWidth: 8; implicitHeight: 8; radius: 4; color: serverMenu.dotColour }
            Label {
                visible: serverMenu.name !== ""
                // As wide as the name, cut short only where the line runs out (`truncate`).
                Layout.preferredWidth: Math.min(Math.ceil(implicitWidth), trigger.availableWidth - 14 - 6 - linkWords.implicitWidth)
                text: serverMenu.name
                textFormat: Text.PlainText
                color: trigger.hovered ? Theme.t1 : Theme.t3
                font.pixelSize: Theme.small
                elide: Text.ElideRight
            }
            Label {
                id: linkWords
                text: serverMenu.name === "" ? serverMenu.connectionWords : "· " + serverMenu.connectionWords
                color: trigger.hovered ? Theme.t1 : Theme.t3
                font.pixelSize: Theme.small
            }
            Item { Layout.fillWidth: true }
        }
        background: Rectangle { radius: Theme.radius(7); color: trigger.hovered || menu.opened ? Theme.l1 : "transparent" }
    }
    Label {
        visible: serverMenu.problem !== ""
        Layout.fillWidth: true
        leftPadding: 8
        rightPadding: 8
        topPadding: 4
        text: serverMenu.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.WrapAtWordBoundaryOrAnywhere
    }

    // The menu (`min-w-64 max-w-96`): Server, this computer and each paired server (the one shown checked), then Add a
    // server…, Manage servers… and Reconnect now.
    AppMenu {
        id: menu
        autoWidth: false
        width: Math.min(384, Math.max(256, widest() + leftPadding + rightPadding))
        Label {
            leftPadding: 6
            topPadding: 4
            bottomPadding: 4
            text: "Server"
            color: Theme.t3
            font.pixelSize: Theme.small
            font.weight: Font.Medium
        }
        Label {
            visible: serverMenu.servers === null
            height: visible ? implicitHeight : 0
            leftPadding: 6
            topPadding: 4
            bottomPadding: 4
            text: "Loading servers…"
            WaitProbe { name: "servers"; screen: "chat"; waiting: serverMenu.servers === null }
            color: Theme.t3
            font.pixelSize: Theme.body
        }
        ServerChoice {
            visible: serverMenu.servers !== null && (session.localAvailable || serverMenu.localKnown !== undefined)
            height: visible ? implicitHeight : 0
            text: "This computer"
            chosen: serverMenu.isLocal(session.server)
            onTriggered: if (!chosen) serverMenu.openLocal()
        }
        Repeater {
            model: serverMenu.remote
            delegate: ServerChoice {
                required property var modelData
                text: modelData.name || serverMenu.hostOf(modelData.origin)
                host: modelData.name ? serverMenu.hostOf(modelData.origin) : ""
                chosen: modelData.origin === session.server
                reachKnown: !chosen
                reach: serverMenu.reach[modelData.origin]
                onTriggered: if (!chosen) session.switchServer(modelData.origin)
            }
        }
        AppMenuLine {}
        AppMenuItem { text: "Add a server…"; onTriggered: addServer.open() }
        AppMenuItem {
            text: "Manage servers…"
            enabled: serverMenu.remote.length > 0
            onTriggered: manageServers.open()
        }
        AppMenuItem { text: "Reconnect now"; onTriggered: session.reconnectNow() }
    }

    // A server in the menu (`DropdownMenuRadioItem`): its reach dot when it is not the one shown, its name with its
    // address under it in mono when it has a name, the check at the right on the one shown.
    component ServerChoice: AppMenuItem {
        id: choice
        property bool chosen: false
        property string host: ""
        property bool reachKnown: false
        property var reach: undefined
        rightPadding: 32
        implicitHeight: host !== "" ? 40 : 26
        contentItem: RowLayout {
            spacing: 8
            Rectangle {
                visible: choice.reachKnown
                implicitWidth: 8
                implicitHeight: 8
                radius: 4
                color: choice.reach === undefined ? Theme.l2 : choice.reach ? Theme.okBase : Theme.badBase
                ToolTip.visible: dotHover.hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: choice.reach === undefined ? "Checking" : choice.reach ? "Reachable" : "Not reachable"
                HoverHandler { id: dotHover }
            }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 0
                Label { Layout.fillWidth: true; text: choice.text; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight }
                Label {
                    visible: choice.host !== ""
                    Layout.fillWidth: true
                    text: choice.host
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Math.round(11 * Theme.rem)
                    elide: Text.ElideRight
                }
            }
        }
        Icon {
            visible: choice.chosen
            anchors.right: parent.right
            anchors.rightMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            shape: "check"
            size: 16
            color: Theme.t1
        }
    }

    // Add a server (`AddServer`): its address, and a one-time code from it when this computer has not paired with it.
    AppDialog {
        id: addServer
        property string problem: ""
        /** The code is with the server: the window stays on its server until it is taken or refused. */
        property bool adding: false
        title: "Add a server"
        description: "The server's address, and a one-time code from it if this app has not paired with it. On that server, the code is in Settings → App → Devices → Pair a new device."
        wide: 448
        footerGap: 12
        onOpened: { problem = ""; adding = false; addressField.clear(); codeField.clear(); addressField.forceActiveFocus() }
        function submit() {
            if (adding) return
            const typed = addressField.text.trim()
            if (typed === "") { problem = "Type the server's address, for example omp.example.com."; return }
            const origin = (typed.indexOf("://") === -1 ? "https://" + typed : typed).replace(/\/+$/, "")
            const known = serverMenu.servers === null ? undefined : serverMenu.servers.servers.find((each) => each.origin === origin)
            if (codeField.text.trim() === "" && known !== undefined) { session.switchServer(known.origin); close(); return }
            if (codeField.text.trim() === "") { problem = "This app has not paired with that server: type a one-time code from it."; return }
            // A wrong code or an address that answers nothing is said here, and the window keeps its server (round 15).
            problem = ""
            adding = true
            session.addServer(typed, codeField.text.trim())
        }
        Connections {
            target: session
            function onServerAddFailed(words) { addServer.adding = false; addServer.problem = words }
            function onServerAdded() { addServer.adding = false; addServer.close() }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 4
            Label { text: "Server address"; color: Theme.t2; font.pixelSize: Theme.small }
            AppField { id: addressField; Layout.fillWidth: true; placeholderText: "omp.example.com"; font.family: Theme.mono; font.pixelSize: Theme.small; Accessible.name: "Server address"; onAccepted: addServer.submit() }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 4
            Label { text: "One-time code (optional)"; color: Theme.t2; font.pixelSize: Theme.small }
            AppField { id: codeField; Layout.fillWidth: true; placeholderText: "ABCD 1234"; font.family: Theme.mono; font.pixelSize: Theme.small; font.capitalization: Font.AllUppercase; Accessible.name: "One-time code"; onAccepted: addServer.submit() }
        }
        Label {
            visible: addServer.problem !== ""
            Layout.fillWidth: true
            text: addServer.problem
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.WrapAtWordBoundaryOrAnywhere
        }
        RowLayout {
            Layout.fillWidth: true
            Item { Layout.fillWidth: true }
            AppButton { size: "sm"; text: addServer.adding ? "Adding…" : "Add and open"; enabled: addressField.text.trim() !== "" && !addServer.adding; onClicked: addServer.submit() }
        }
    }

    // Manage servers: each paired server's address and its name (kept as it is left), and Forget (not the one shown).
    AppDialog {
        id: manageServers
        title: "Manage servers"
        description: "Name the servers this app has opened, or forget one. A forgotten server can be opened again with its address."
        wide: 448
        ListView {
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(320, contentHeight)
            clip: true
            model: serverMenu.remote
            delegate: ColumnLayout {
                id: managed
                required property var modelData
                required property int index
                readonly property bool current: modelData.origin === session.server
                width: ListView.view.width
                spacing: 0
                RowLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 12
                    Layout.bottomMargin: 12
                    spacing: 8
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Label { Layout.fillWidth: true; text: serverMenu.hostOf(managed.modelData.origin); color: Theme.t3; font.family: Theme.mono; font.pixelSize: Theme.small; elide: Text.ElideRight }
                        AppField {
                            id: nameField
                            Layout.fillWidth: true
                            text: managed.modelData.name || ""
                            maximumLength: 40
                            placeholderText: "Name (optional)"
                            Accessible.name: "Name of " + serverMenu.hostOf(managed.modelData.origin)
                            function save() { if (text.trim() !== (managed.modelData.name || "")) session.renameServer(managed.modelData.origin, text) }
                            onEditingFinished: save()
                        }
                    }
                    AppButton {
                        Layout.alignment: Qt.AlignBottom
                        variant: "ghost"
                        size: "sm"
                        text: "Forget"
                        enabled: !managed.current
                        ToolTip.visible: hovered && managed.current
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: "This window shows this server; open another one first."
                        onClicked: session.forgetServer(managed.modelData.origin)
                    }
                }
                Rectangle { visible: managed.index < serverMenu.remote.length - 1; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
            }
        }
    }
}
