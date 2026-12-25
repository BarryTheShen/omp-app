import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "mcp.mjs" as M
import "pressed.mjs" as Pressed

// omp's MCP servers in Settings → Tools, as the web page's (`McpServers.tsx`): every server in your MCP file and this
// folder's, each with how omp reaches it, where it is kept, its state in the open chat, an on/off switch, Test, Sign in
// again (a server signing in through a page), Edit and Remove; Add a server opens the editor (`McpEditor.qml`), which
// takes a form or JSON. Writes go through omp's own config code (`A1.mcpConfig`), then the open chat reads its servers
// again (`/mcp reload`). Servers omp found elsewhere (another app's settings) can be turned on or off here, not changed.
// omp signs in inside a chat, so Sign in again goes through the open chat (its page and question shown here).
ColumnLayout {
    id: mcp
    spacing: 4
    // The folder whose own MCP file is listed with yours (`<folder>/.omp/mcp.json`).
    property string folder: ""
    readonly property bool chatOpen: session.chatId !== ""
    property var servers: null
    property var live: []
    property string problem: ""
    property string done: ""
    // The row acting (its key) while a switch, Test or a remove runs.
    property string busy: ""
    // Test's answer by row.
    property var tested: ({})
    // The server being signed in to.
    property string signing: ""
    property var removing: null
    /** The servers being removed: they have no row, neither as omp's file has them nor as the open chat still has. */
    readonly property var leaving: Pressed.pressesOf(session.presses, "mcp").map((press) => press.on)
    function staying(list) { return leaving.length === 0 ? list : list.filter((server) => !leaving.includes(server.scope + "\u0000" + server.name)) }
    /** The names removed here: the open chat goes on listing one until its omp has read the files again. */
    property var removed: []
    readonly property var rows: M.serverRows(staying(servers === null ? [] : servers), staying(live).filter((server) => !removed.includes(server.name)), chatOpen)
    readonly property PortCalls calls: PortCalls {}

    // A read that fails keeps the list shown, and says so. The rows are free again (`busy`) with it: a switch showed what
    // was there before the write until the list came.
    function read() {
        calls.call("A1.mcpConfig", "servers", { folder: folder }, (result) => { mcp.servers = result.servers; mcp.busy = "" }, (why) => {
            mcp.busy = ""
            if (mcp.servers === null) mcp.servers = []
            mcp.problem = "omp's MCP files could not be read: " + why
        })
        if (chatOpen) calls.forChat("A1.mcpCommands", "servers", {}, (result) => { mcp.live = result.servers }, () => { mcp.live = [] })
        else live = []
    }
    // After a write: the open chat reads its servers again, and the lists are read again.
    function changed(what) {
        const after = (reloaded) => {
            mcp.done = M.changedWords(what, reloaded)
            mcp.read()
        }
        if (!chatOpen) {
            after(null)
            return
        }
        calls.forChat("A1.mcpCommands", "action", { operationId: "qt-" + Date.now() + "-" + Math.random().toString(36).slice(2), operation: "reload" },
                      (result) => after(result.message === undefined ? null : result.message), () => after(null))
    }
    function act(key, method, args, what) {
        busy = key
        problem = ""
        done = ""
        calls.call("A1.mcpConfig", method, Object.assign({ folder: folder }, args), () => mcp.changed(what), (why) => {
            mcp.busy = ""
            mcp.problem = why
        })
    }
    function remove(server) {
        const key = server.scope + "\u0000" + server.name
        problem = ""
        done = ""
        calls.press({
            kind: "mcp", on: key, makes: { gone: true },
            steps: [["A1.mcpConfig", "remove", { folder: folder, scope: server.scope, name: server.name }]],
            read: ["A1.mcpConfig", "servers", { folder: folder }]
        }, (listed) => {
            if (listed !== null) mcp.servers = listed.servers
            mcp.removed = mcp.removed.concat([server.name])
            mcp.changed(server.name + " removed.")
        }, (why) => { mcp.problem = why })
    }
    function test(row) {
        busy = row.key
        const next = Object.assign({}, tested)
        delete next[row.key]
        tested = next
        const said = (answer) => {
            const shown = Object.assign({}, mcp.tested)
            shown[row.key] = answer
            mcp.tested = shown
            mcp.busy = ""
            mcp.read()
        }
        calls.forChat("A1.mcpCommands", "action",
                      { operationId: "qt-" + Date.now() + "-" + Math.random().toString(36).slice(2), operation: "test", name: row.server.name, scope: row.server.scope },
                      (result) => said(result.message === undefined || result.message === null ? "Connected." : result.message),
                      (why) => said("Not connected: " + why))
    }
    function signInAgain(name) {
        signing = name
        problem = ""
        done = ""
        session.hostRequest("mcp:reauth", "mcp_reauth", JSON.stringify({ name: name }))
    }
    Component.onCompleted: read()
    // Shown again (Settings opened again, its Tools page picked): read again, as the web's page is made again each time;
    // the list has no change events, so a server another device added or removed stayed as it was (round 31).
    onVisibleChanged: if (visible) read()
    onChatOpenChanged: read()
    onFolderChanged: read()
    Connections {
        target: session
        function onHostAnswered(tag, failed, answer) {
            if (tag === "mcp:cancel" && failed) mcp.problem = "Not cancelled: " + answer
            if (tag !== "mcp:reauth") return
            const name = mcp.signing
            mcp.signing = ""
            session.clearSignIn()
            if (failed) {
                mcp.problem = "Could not sign in to " + name + ": " + answer
                return
            }
            const result = JSON.parse(answer)
            if (result.cancelled === true) mcp.done = "Sign-in to " + name + " cancelled."
            else if (result.status === "disconnected") mcp.problem = "Signed in to " + name + " again, but it did not connect."
            else mcp.done = M.signedInWords(name, result.status)
            mcp.read()
        }
    }

    RowLayout {
        Layout.topMargin: 24
        Layout.fillWidth: true
        Label {
            Layout.fillWidth: true
            text: "MCP servers"
            color: Theme.t3
            font.pixelSize: Theme.small
            font.weight: Font.Medium
            Accessible.role: Accessible.Heading
        }
        AppButton {
            size: "sm"
            variant: "outline"
            shape: "plus"
            text: "Add a server"
            onClicked: editor.edit(null)
        }
    }
    Label {
        Layout.fillWidth: true
        text: "Programs that give omp more tools. Yours reach every folder; a folder's own reach the chats in it." +
              (mcp.chatOpen ? "" : " Open a chat to see which connect.")
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Label {
        visible: mcp.servers === null
        Layout.topMargin: 4
        text: "Reading omp's MCP servers…"
        WaitProbe { name: "mcp servers"; screen: "settings"; waiting: mcp.servers === null }
        color: Theme.t3
        font.pixelSize: Theme.body
    }
    Label {
        visible: mcp.servers !== null && mcp.rows.length === 0
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: "No MCP servers yet. Add one, or paste its JSON from the server's page."
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Repeater {
        model: mcp.rows
        delegate: ColumnLayout {
            id: row
            required property var modelData
            Layout.fillWidth: true
            spacing: 6
            Accessible.role: Accessible.ListItem
            Accessible.name: modelData.server.name
            RowLayout {
                Layout.topMargin: 8
                Layout.fillWidth: true
                spacing: 10
                Rectangle {
                    Layout.alignment: Qt.AlignTop
                    Layout.topMargin: 6
                    implicitWidth: 8
                    implicitHeight: 8
                    radius: 4
                    color: Theme.c[row.modelData.dot]
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 2
                    RowLayout {
                        spacing: 8
                        Label { text: row.modelData.server.name; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium; elide: Text.ElideRight }
                        Label { text: row.modelData.line; color: Theme.t3; font.pixelSize: Theme.small }
                    }
                    Label {
                        Layout.fillWidth: true
                        text: row.modelData.reach
                        color: Theme.t3
                        font.family: row.modelData.elsewhere ? "" : Theme.mono
                        font.pixelSize: Theme.small
                        elide: row.modelData.elsewhere ? Text.ElideNone : Text.ElideRight
                        wrapMode: row.modelData.elsewhere ? Text.Wrap : Text.NoWrap
                    }
                }
                AppSwitch {
                    Layout.alignment: Qt.AlignTop
                    on: row.modelData.on
                    enabled: mcp.busy === ""
                    Accessible.name: row.modelData.server.name + " on"
                    onToggled: mcp.act(row.modelData.key, "setEnabled",
                                       { scope: row.modelData.server.scope, name: row.modelData.server.name, enabled: checked },
                                       row.modelData.server.name + (checked ? " turned on." : " turned off."))
                }
            }
            Flow {
                visible: !row.modelData.elsewhere
                Layout.fillWidth: true
                Layout.leftMargin: 18
                spacing: 4
                SettingRow.Plain {
                    visible: row.modelData.canTest
                    enabled: mcp.busy === ""
                    text: mcp.busy === row.modelData.key ? "Testing…" : "Test"
                    onClicked: mcp.test(row.modelData)
                }
                SettingRow.Plain {
                    visible: row.modelData.canSignIn
                    enabled: mcp.signing === ""
                    text: mcp.signing === row.modelData.server.name ? "Waiting…" : "Sign in again"
                    onClicked: mcp.signInAgain(row.modelData.server.name)
                }
                SettingRow.Plain {
                    enabled: mcp.busy === ""
                    text: "Edit"
                    onClicked: editor.edit(row.modelData.server)
                }
                SettingRow.Plain {
                    danger: true
                    enabled: mcp.busy === ""
                    text: "Remove"
                    onClicked: {
                        mcp.removing = row.modelData.server
                        removePopup.open()
                    }
                }
                Label {
                    visible: mcp.tested[row.modelData.key] !== undefined
                    height: 28
                    verticalAlignment: Text.AlignVCenter
                    text: mcp.tested[row.modelData.key] === undefined ? "" : mcp.tested[row.modelData.key]
                    color: Theme.t2
                    font.pixelSize: Theme.small
                    Accessible.role: Accessible.StaticText
                }
            }
            Rectangle { Layout.fillWidth: true; Layout.topMargin: 4; implicitHeight: 1; color: Theme.l1 }
        }
    }
    SignInProgress {
        visible: mcp.signing !== "" && mcp.chatOpen
        Layout.fillWidth: true
        Layout.topMargin: 6
        subject: mcp.signing
        cancelTag: "mcp:cancel"
        onCancelling: mcp.problem = ""
    }
    Label {
        visible: mcp.done !== "" && mcp.signing === ""
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: mcp.done
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.StaticText
    }
    Label {
        visible: mcp.problem !== ""
        Layout.fillWidth: true
        Layout.topMargin: 4
        text: mcp.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }

    McpEditor {
        id: editor
        hasFolder: mcp.folder !== ""
        // A save: omp writes it, the open chat reads its servers again; a failure stays in the editor.
        onWantsSave: (change) => mcp.calls.call("A1.mcpConfig", "save", Object.assign({ folder: mcp.folder }, change), () => {
            editor.saved()
            mcp.problem = ""
            mcp.changed(change.previousName === null ? change.name + " added." : change.name + " saved.")
        }, (why) => editor.refused(why))
    }

    // Remove: omp drops it from its MCP file, after a yes.
    Popup {
        id: removePopup
        modal: true
        focus: true
        parent: Overlay.overlay
        anchors.centerIn: Overlay.overlay
        width: 400
        padding: 20
        background: PopSurface {}
        Overlay.modal: Scrim {}
        onClosed: mcp.removing = null
        contentItem: ColumnLayout {
            spacing: 10
            DialogTitle { Layout.fillWidth: true; text: "Remove " + (mcp.removing === null ? "" : mcp.removing.name) + "?" }
            Label {
                Layout.fillWidth: true
                text: "omp drops it from " + (mcp.removing !== null && mcp.removing.scope === "project" ? "this folder's MCP file" : "your MCP file") +
                      ", with its settings and keys. To have it back, add it again."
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
                        const gone = mcp.removing
                        removePopup.close()
                        if (gone === null) return
                        mcp.remove(gone)
                    }
                }
            }
        }
    }
}
