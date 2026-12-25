import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "access.mjs" as A
import "pressed.mjs" as Pressed

// Agent access (#20), as the web app's side panel shows it (`panels/access/AccessPanel.tsx`, `ThisComputer.tsx`,
// `DirectGrants.tsx`): this computer's own section (set up and link, the switch, requests, review, the sessions agents
// run, chats with access, shared folders, remove), the computers the server lists with their switch and what ran on
// them, and the recent activity. This computer's part speaks to its agent through the session (`accessCall`); the
// list is the server's (`machines`, `machinesCall`). The system asks the person's password for each grant.
ScrollView {
    id: panel
    readonly property Item wheel: SmoothScroll { parent: panel; anchors.fill: parent; z: 10; flickable: panel.contentItem as Flickable }
    required property var session
    /** The chats of the folder (the chat list's rows), offered to give access and naming what ran. */
    property var chats: []
    /** The chat open beside the panel. */
    property string current: ""
    signal openChat(string threadId)

    contentWidth: availableWidth
    clip: true

    readonly property string settingUp: "Setting up…"
    readonly property string waitingForPassword: "Waiting for your password…"

    // —— This computer ——
    property var here: null
    property var status: null
    property string busy: ""
    property string failed: ""
    property var done: null
    property bool removingAccess: false
    property var told: ({})
    readonly property var sessions: A.sessionsList(told)

    // —— The server's computers ——
    readonly property PortCalls calls: PortCalls {}
    readonly property var machines: {
        try {
            const read = session.machines === "" ? null : JSON.parse(session.machines)
            return read === null ? null : Pressed.pressedItems(read, Pressed.pressesOf(session.presses, "machines"))
        } catch (error) {
            return null
        }
    }
    readonly property var listed: machines === null ? [] : machines.map((machine) => machine.alias)
    readonly property var stand: A.standing(here, listed)
    property var said: null
    property string openMachine: ""
    property var history: []
    property string removingMachine: ""
    property var feed: []
    property real now: Date.now()

    readonly property var asks: stand.controls && status && status.folders ? status.folders.asks : []
    readonly property var shared: stand.controls && status && status.folders ? status.folders.shared : []
    readonly property var chatRequests: stand.controls && status && status.chats ? status.chats.requests : []
    readonly property var chatsAllowed: stand.controls && status && status.chats ? status.chats.granted : []
    readonly property bool reviewing: status !== null && status.review.pending === true
    readonly property var state: status === null ? null : status.state
    readonly property bool waiting: busy !== ""

    function read() {
        session.accessCall("ac:here", "here", "{}")
    }
    function readStatus() {
        session.accessCall("ac:status", "status", "{}")
    }
    function act(op, saying, args) {
        busy = saying
        failed = ""
        session.accessCall("ac:act", op, JSON.stringify(args || {}))
    }
    function setUp(moving) {
        busy = settingUp
        done = null
        failed = ""
        session.accessCall(moving ? "ac:move" : "ac:setUp", "setUp", JSON.stringify({ moving: moving }))
    }
    function removeAccess() {
        removingAccess = false
        busy = "Removing agent access…"
        done = null
        failed = ""
        session.accessCall("ac:remove", "remove", "{}")
    }
    function finished(title, answer) {
        done = { title: title, ok: answer.ok === true, problems: answer.problems || [], changes: answer.changes || [] }
    }
    function chatName(threadId) {
        const row = chats.find((chat) => chat.id === threadId)
        return row ? row.title : undefined
    }
    function toggle(machineId) {
        if (openMachine === machineId) {
            openMachine = ""
            return
        }
        openMachine = machineId
        history = []
        session.machinesCall("mc:history:" + machineId, "history", JSON.stringify({ machineId: machineId, limit: 100 }))
    }
    function turnOff(machine) {
        said = { text: machine.alias + " is turning off.", failed: false }
        session.machinesCall("mc:off:" + machine.alias, "off", JSON.stringify({ machineId: machine.id }))
    }
    function removeMachine(machine) {
        removingMachine = ""
        calls.press({ kind: "machines", on: machine.id, makes: { gone: true }, steps: [["A0.deviceAccess", "remove", { machineId: machine.id }]] }, (left) => {
            session.machines = JSON.stringify(left.machines)
            if (openMachine === machine.id) openMachine = ""
            said = { text: machine.alias + " was removed from this server; its keys no longer work.", failed: false }
        }, (words) => { said = { text: words, failed: true } })
    }

    // This computer is read when the panel shows and each time the window gets in: an answer asked for before the
    // window's session started is not taken, and setup or the server may have changed it since.
    onVisibleChanged: if (visible) read()
    Connections {
        target: panel.session
        function onStateChanged() {
            if (panel.session.state === "connected") panel.read()
        }
    }
    // The switch as the agent says it, once this panel controls the computer.
    onStandChanged: if (stand.controls && status === null) readStatus()
    Timer {
        // The minutes left count down without a word from the agent or the server.
        interval: 30000
        running: panel.visible
        repeat: true
        onTriggered: panel.now = Date.now()
    }
    Connections {
        target: panel.session
        function onAccessEvent(text) {
            let event
            try {
                event = JSON.parse(text)
            } catch (error) {
                return
            }
            if (event.type === "wrapper") panel.told = A.sessionsWith(panel.told, event)
            else if (event.type === "state" || event.type === "folders" || event.type === "chats") {
                if (panel.stand.controls) panel.readStatus()
            }
        }
        function onAccessActivity(text) {
            try {
                panel.feed = A.feedWith(panel.feed, JSON.parse(text))
            } catch (error) {
            }
        }
        function onAccessAnswered(tag, text) {
            let answer = null
            try {
                answer = JSON.parse(text)
            } catch (error) {
            }
            if (tag === "ac:here") panel.here = answer
            else if (tag === "ac:status") panel.status = answer
            else if (tag === "ac:act") {
                if (answer && answer.state) panel.status = answer
                panel.busy = ""
            } else if (tag === "ac:setUp" || tag === "ac:move") {
                panel.finished(tag === "ac:move" ? "Agent access moved to this server." : "Setup is complete.", answer || {})
                panel.told = ({})
                panel.busy = ""
                panel.said = null
                panel.readStatus()
                panel.read()
            } else if (tag === "ac:remove") {
                panel.finished("Agent access was removed.", answer || {})
                panel.status = null
                panel.told = ({})
                panel.busy = ""
                panel.read()
            } else if (tag.startsWith("mc:history:")) {
                if (tag === "mc:history:" + panel.openMachine) panel.history = A.oneRowPerRun(answer.activity || [])
            } else if (tag.startsWith("mc:off:")) {
                const alias = tag.slice(7)
                if (!answer || !answer.sent) panel.said = { text: alias + " is already off.", failed: false }
            }
        }
        function onAccessFailed(tag, words) {
            if (tag === "ac:here") panel.here = null
            else if (tag.startsWith("ac:")) {
                panel.failed = words
                panel.busy = ""
                if (tag !== "ac:act" && tag !== "ac:status") panel.read()
            } else if (tag.startsWith("mc:")) panel.said = { text: words, failed: true }
        }
    }

    ColumnLayout {
        width: panel.availableWidth
        spacing: 0

        Label {
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.bottomMargin: 8
            visible: panel.session.machinesProblem !== "" || panel.machines === null
            text: panel.session.machinesProblem !== "" ? panel.session.machinesProblem : "Loading computers…"
            WaitProbe { name: "agent access"; screen: "access"; waiting: panel.session.machinesProblem === "" && panel.machines === null }
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.WordWrap
        }

        ColumnLayout {
            Layout.fillWidth: true
            spacing: 0
            visible: panel.session.machinesProblem === "" && panel.machines !== null

            Note {
                Layout.topMargin: 12
                text: "Agents can reach a computer only while agent access is on. Access can be turned on only at the "
                      + "computer itself, in this panel of its desktop app or with omp-app-device on. It can be turned off "
                      + "from any device."
            }

            // —— This computer (when this computer has agent access's parts) ——
            ColumnLayout {
                id: thisComputer
                Layout.fillWidth: true
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                Layout.topMargin: 4
                Layout.bottomMargin: 12
                spacing: 8
                visible: panel.here !== null && panel.here.installed === true
                Accessible.name: "This computer"

                Label { text: "This computer"; color: Theme.t3; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
                Label {
                    Layout.fillWidth: true
                    textFormat: Text.StyledText
                    wrapMode: Text.WordWrap
                    color: Theme.t2
                    font.pixelSize: Theme.px(13)
                    readonly property string stateLine: panel.state === null ? "" : " · " + A.stateText(panel.state, panel.now)
                    text: {
                        const stand = panel.stand
                        const b = (words) => "<b>" + panel.esc(words) + "</b>"
                        if (stand.linkedHere) return b(stand.alias) + panel.esc(stateLine)
                        if (stand.elsewhere !== null)
                            return b(panel.here.linked.alias) + panel.esc(stateLine) + "<br>Linked to " + panel.esc(stand.elsewhere)
                                + ": its agents can work on this computer while agent access is on. To let this server's agents "
                                + "work here instead, move agent access to this server; an administrator password is required."
                        if (stand.forgotten)
                            return b(stand.alias) + " was removed from this server, so its agents can no longer reach this "
                                + "computer. Link it again to restore access."
                        return "Allow this server's agents to work on this computer while agent access is turned on. Setup "
                            + "requires an administrator password once."
                    }
                }

                // Chat requests
                Heading { visible: panel.chatRequests.length > 0; text: "Chat requests" }
                Repeater {
                    model: panel.chatRequests
                    delegate: Box {
                        required property var modelData
                        Accessible.name: "Request from " + modelData.chat
                        Label {
                            Layout.fillWidth: true
                            textFormat: Text.StyledText
                            wrapMode: Text.WordWrap
                            color: Theme.t2
                            font.pixelSize: Theme.px(12)
                            text: "The chat <font color=\"" + Theme.t1 + "\">" + panel.esc(A.unreordered(modelData.chat)) + "</font> on "
                                  + panel.esc(A.hostOf(modelData.server)) + " asks to reach this computer."
                        }
                        Small { text: "Once allowed, it can run commands here whenever agent access is on, until you remove it." }
                        Flow {
                            Layout.fillWidth: true
                            spacing: 8
                            Fill {
                                text: "Allow"
                                enabled: !panel.waiting
                                onClicked: panel.act("allow-chat", panel.waitingForPassword, { threadId: modelData.threadId })
                            }
                            PanelButton {
                                text: "Deny"
                                enabled: !panel.waiting
                                onClicked: panel.act("deny-chat", "Denying…", { threadId: modelData.threadId })
                            }
                        }
                    }
                }

                // Folder requests
                Heading { visible: panel.asks.length > 0; text: "Folder requests" }
                Repeater {
                    model: panel.asks
                    delegate: Box {
                        required property var modelData
                        Accessible.name: "Request for " + modelData.path
                        Label {
                            Layout.fillWidth: true
                            wrapMode: Text.WrapAnywhere
                            color: Theme.t2
                            font.pixelSize: Theme.px(12)
                            text: A.folderAskText(modelData)
                        }
                        Small { visible: modelData.why !== ""; text: "Reason given: " + A.unreordered(modelData.why) }
                        Small {
                            visible: modelData.write
                            text: "Changed files can include ones that run later, such as a project's scripts or Git hooks."
                        }
                        Flow {
                            Layout.fillWidth: true
                            spacing: 8
                            Fill {
                                text: modelData.write ? "Allow reading only" : "Allow"
                                enabled: !panel.waiting
                                onClicked: panel.act("allow-folder", panel.waitingForPassword, { id: modelData.id, write: false })
                            }
                            PanelButton {
                                visible: modelData.write
                                outlined: true
                                text: "Allow reading and changes"
                                enabled: !panel.waiting
                                onClicked: panel.act("allow-folder", panel.waitingForPassword, { id: modelData.id, write: true })
                            }
                            PanelButton {
                                text: "Deny"
                                enabled: !panel.waiting
                                onClicked: panel.act("deny-folder", "Denying…", { id: modelData.id })
                            }
                        }
                    }
                }

                // The review the guard holds after an access with sudo
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: panel.stand.controls && panel.reviewing
                    spacing: 4
                    Small { color: Theme.t2; text: "Review the changes made during the last session before turning access on again:" }
                    Repeater {
                        model: panel.status && panel.status.review ? panel.status.review.changed : []
                        delegate: Small { required property var modelData; text: "• " + A.unreordered(modelData) }
                    }
                    Fill {
                        text: "Mark as reviewed"
                        enabled: !panel.waiting
                        onClicked: panel.act("acknowledge", panel.waitingForPassword, {})
                    }
                }

                // The switch
                Lengths {
                    visible: panel.stand.controls && panel.state !== null && !panel.state.on
                    label: "Turn on for"
                    lengths: A.ON_FOR
                    enabled: !panel.waiting && !panel.reviewing
                    onPicked: (minutes) => panel.act("on", panel.waitingForPassword, { minutes: minutes })
                }
                Fill {
                    visible: panel.stand.controls && panel.state !== null && panel.state.on === true
                    danger: true
                    text: "Turn off"
                    enabled: !panel.waiting
                    onClicked: panel.act("off", "Turning off…", {})
                }
                Lengths {
                    visible: panel.stand.controls && panel.state !== null && panel.state.on === true
                    label: "Extend by"
                    lengths: A.EXTEND_BY
                    enabled: !panel.waiting
                    onPicked: (minutes) => panel.act("extend", panel.waitingForPassword, { minutes: minutes })
                }
                Lengths {
                    visible: panel.stand.controls && panel.state !== null && panel.state.on === true && panel.state.sudoUntil === null
                    label: "Allow sudo for"
                    lengths: A.SUDO_FOR
                    enabled: !panel.waiting
                    onPicked: (minutes) => panel.act("sudo", panel.waitingForPassword, { minutes: minutes })
                }
                Small { visible: panel.stand.controls && panel.state !== null; text: "Each action requires your password." }

                // Access given without an agent asking: a chat, a folder
                ColumnLayout {
                    id: grants
                    Layout.fillWidth: true
                    visible: panel.stand.controls && panel.status !== null
                    spacing: 6
                    readonly property var recent: panel.chats.slice(0, 20).map((chat) => ({ threadId: chat.id, name: chat.title === "" ? "Untitled chat" : chat.title }))
                    readonly property var choices: A.chatChoices(panel.current === "" ? null : panel.current, recent,
                                                                 panel.chatsAllowed.map((grant) => grant.threadId))
                    Heading { text: "Give a chat access" }
                    Small { text: "It can then run commands here whenever agent access is on, without asking first." }
                    Small { visible: grants.choices.length === 0; text: "Every recent chat here already has access." }
                    RowLayout {
                        Layout.fillWidth: true
                        visible: grants.choices.length > 0
                        ComboBox {
                            id: chatPick
                            Layout.fillWidth: true
                            model: grants.choices.map((each) => each.label)
                            Accessible.name: "Chat to give access"
                            font.pixelSize: Theme.px(12)
                            // The web's outline select (`SelectTrigger`), in the theme's colours.
                            contentItem: Label {
                                leftPadding: 8
                                text: chatPick.displayText
                                color: Theme.t1
                                font.pixelSize: Theme.px(12)
                                elide: Text.ElideRight
                                verticalAlignment: Text.AlignVCenter
                            }
                            indicator: Icon {
                                x: chatPick.width - width - 8
                                anchors.verticalCenter: parent.verticalCenter
                                shape: "chevron-down"
                                color: Theme.t3
                            }
                            background: Rectangle {
                                implicitHeight: 28
                                radius: Theme.radius(6)
                                color: chatPick.hovered ? Theme.l1 : "transparent"
                                border.color: Theme.l3
                            }
                            popup.background: PopSurface { radius: Theme.radius(8) }
                            delegate: ItemDelegate {
                                required property var modelData
                                required property int index
                                width: chatPick.width
                                highlighted: chatPick.highlightedIndex === index
                                contentItem: Label {
                                    text: modelData
                                    color: Theme.t1
                                    font.pixelSize: Theme.px(12)
                                    elide: Text.ElideRight
                                }
                                background: Rectangle { color: highlighted ? Theme.l2 : "transparent" }
                            }
                        }
                        Fill {
                            text: "Give access"
                            enabled: !panel.waiting && grants.choices.length > 0
                            onClicked: {
                                const chosen = grants.choices[Math.max(0, chatPick.currentIndex)]
                                panel.act("add-chat", panel.waitingForPassword, { threadId: chosen.threadId, chat: chosen.name })
                            }
                        }
                    }
                    Heading { text: "Share a folder" }
                    Small { text: "A folder in your home, as ~/projects/app or a full path. Agents can use it whenever agent access is on." }
                    TextField {
                        id: folderPath
                        Layout.fillWidth: true
                        placeholderText: "~/projects/app"
                        Accessible.name: "Share a folder"
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                        color: Theme.t1
                        placeholderTextColor: Theme.t3
                        background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: folderPath.activeFocus ? Theme.accent : Theme.l3 }
                        onAccepted: if (text.trim() !== "") panel.act("share-folder", panel.waitingForPassword, { path: text.trim(), write: false })
                    }
                    Flow {
                        Layout.fillWidth: true
                        spacing: 8
                        Fill {
                            text: "Share, reading only"
                            enabled: !panel.waiting && folderPath.text.trim() !== ""
                            onClicked: panel.act("share-folder", panel.waitingForPassword, { path: folderPath.text.trim(), write: false })
                        }
                        PanelButton {
                            outlined: true
                            text: "Share, reading and changes"
                            enabled: !panel.waiting && folderPath.text.trim() !== ""
                            onClicked: panel.act("share-folder", panel.waitingForPassword, { path: folderPath.text.trim(), write: true })
                        }
                    }
                    Small { text: "Changed files can include ones that run later, such as a project's scripts or Git hooks." }
                }

                // Set up, link again, or move here
                Fill {
                    visible: !panel.stand.linkedHere
                    outlinedLook: panel.stand.elsewhere !== null
                    enabled: !panel.waiting
                    text: panel.busy === panel.settingUp ? panel.busy
                          : panel.stand.elsewhere !== null ? "Move agent access to this server"
                          : panel.stand.forgotten ? "Link this computer again" : "Set up agent access"
                    onClicked: panel.setUp(panel.stand.elsewhere !== null)
                }
                Small { visible: panel.busy !== "" && panel.busy !== panel.settingUp; color: Theme.t2; text: panel.busy }
                Small { visible: panel.failed !== ""; color: Theme.bad; text: panel.failed }

                // What each agent session ran and showed
                Heading { visible: panel.stand.controls && panel.sessions.length > 0; text: "Agent sessions on this computer" }
                Repeater {
                    model: panel.stand.controls ? panel.sessions : []
                    delegate: Box {
                        required property var modelData
                        Label {
                            Layout.fillWidth: true
                            wrapMode: Text.WrapAnywhere
                            text: A.sessionTitle(modelData)
                            color: Theme.t2
                            font.pixelSize: Theme.px(12)
                            font.weight: Font.Medium
                        }
                        Repeater {
                            model: modelData.commands
                            delegate: Label {
                                required property var modelData
                                required property int index
                                Layout.fillWidth: true
                                wrapMode: Text.WrapAnywhere
                                text: (index + 1) + ". " + modelData.text + (modelData.exit !== null ? " → exit code " + modelData.exit : "")
                                color: Theme.t3
                                font.family: Theme.mono
                                font.pixelSize: Theme.px(11)
                            }
                        }
                        Rectangle {
                            Layout.fillWidth: true
                            visible: modelData.text !== ""
                            implicitHeight: Math.min(192, output.implicitHeight + 12)
                            radius: Theme.radius(4)
                            color: Theme.l1
                            clip: true
                            Flickable {
                                SmoothScroll {}
                                anchors.fill: parent
                                anchors.margins: 6
                                contentHeight: output.implicitHeight
                                clip: true
                                // The newest output in view, as a terminal shows it.
                                onContentHeightChanged: contentY = Math.max(0, contentHeight - height)
                                Label {
                                    id: output
                                    width: parent.width
                                    text: modelData.text
                                    wrapMode: Text.WrapAnywhere
                                    textFormat: Text.PlainText
                                    color: Theme.t2
                                    font.family: Theme.mono
                                    font.pixelSize: Theme.px(11)
                                }
                            }
                        }
                    }
                }

                // Chats with access
                Heading { visible: panel.chatsAllowed.length > 0; text: "Chats with access" }
                Small { visible: panel.chatsAllowed.length > 0; text: "Only these chats can run commands here while agent access is on." }
                Repeater {
                    model: panel.chatsAllowed
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 0
                            Label { Layout.fillWidth: true; wrapMode: Text.WrapAnywhere; text: A.unreordered(modelData.chat); color: Theme.t1; font.pixelSize: Theme.px(12) }
                            Label { Layout.fillWidth: true; wrapMode: Text.WrapAnywhere; text: A.hostOf(modelData.server); color: Theme.t3; font.pixelSize: Theme.px(12) }
                        }
                        PanelButton {
                            text: "Remove"
                            tip: "Take access away from " + modelData.chat
                            enabled: !panel.waiting
                            onClicked: panel.act("remove-chat", "Removing the chat's access…", { threadId: modelData.threadId })
                        }
                    }
                }

                // Shared folders
                Heading { visible: panel.shared.length > 0; text: "Shared folders" }
                Small { visible: panel.shared.length > 0; text: "Agents can use these folders while agent access is on." }
                Repeater {
                    model: panel.shared
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 0
                            Label { Layout.fillWidth: true; wrapMode: Text.WrapAnywhere; text: A.unreordered(modelData.path); color: Theme.t1; font.family: Theme.mono; font.pixelSize: Theme.px(12) }
                            Label { Layout.fillWidth: true; wrapMode: Text.WordWrap; text: A.sharedText(modelData); color: Theme.t3; font.pixelSize: Theme.px(12) }
                        }
                        PanelButton {
                            text: "Remove"
                            tip: "Stop sharing " + modelData.path
                            enabled: !panel.waiting
                            onClicked: panel.act("remove-folder", "Removing the folder…", { path: modelData.path })
                        }
                    }
                }

                // Remove agent access from this computer
                PanelButton {
                    visible: panel.here !== null && panel.here.setUp === true && !(panel.state !== null && panel.state.on === true)
                    text: "Remove agent access"
                    pressedLook: panel.removingAccess
                    enabled: !panel.waiting
                    onClicked: panel.removingAccess = !panel.removingAccess
                }
                // The confirmation is a row of its own, away from Remove: a double click never lands on it.
                Box {
                    visible: panel.removingAccess
                    Accessible.name: "Remove agent access from this computer?"
                    Small {
                        color: Theme.t2
                        text: "Remove agent access from this computer? The server it is linked to will no longer list it, and "
                              + "the account and settings created during setup will be deleted. An administrator password is required."
                    }
                    Row {
                        spacing: 8
                        PanelButton { outlined: true; text: "Cancel"; onClicked: panel.removingAccess = false }
                        Fill { danger: true; text: "Remove"; onClicked: panel.removeAccess() }
                    }
                }

                // What setup or remove did
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: panel.done !== null
                    spacing: 2
                    Small { color: panel.done !== null && panel.done.ok ? Theme.t2 : Theme.bad; text: panel.done === null ? "" : A.doneLead(panel.done) }
                    Repeater {
                        model: panel.done === null ? [] : panel.done.problems
                        delegate: Small { required property var modelData; color: Theme.bad; text: "• " + modelData }
                    }
                    Repeater {
                        model: panel.done === null ? [] : panel.done.changes
                        delegate: Small { required property var modelData; text: "• " + modelData }
                    }
                }
            }

            Small {
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                Layout.bottomMargin: 8
                visible: panel.said !== null
                color: panel.said !== null && panel.said.failed ? Theme.bad : Theme.t2
                text: panel.said === null ? "" : panel.said.text
            }

            // —— The computers the server lists ——
            Note {
                visible: panel.machines !== null && panel.machines.length === 0
                text: "No computers are linked. On a computer with the desktop app, use Set up agent access above. On a "
                      + "server, run omp-app-device enroll with a one-time code from Settings → App → Devices."
            }
            Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1; visible: panel.machines !== null && panel.machines.length > 0 }
            Repeater {
                model: panel.machines === null ? [] : panel.machines
                delegate: ColumnLayout {
                    id: row
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 0
                    readonly property bool shown: panel.openMachine === modelData.id
                    RowLayout {
                        Layout.fillWidth: true
                        Layout.leftMargin: 12
                        Layout.rightMargin: 12
                        Layout.topMargin: 6
                        ToolButton {
                            Layout.fillWidth: true
                            Accessible.name: row.modelData.alias + ": what ran"
                            onClicked: panel.toggle(row.modelData.id)
                            contentItem: RowLayout {
                                spacing: 6
                                Icon { shape: "chevron-right"; size: 14; rotation: row.shown ? 90 : 0; color: Theme.t3 }
                                Rectangle { implicitWidth: 8; implicitHeight: 8; radius: 4; color: row.modelData.state.on ? Theme.badBase : Theme.l2 }
                                Label {
                                    Layout.fillWidth: true
                                    text: row.modelData.alias
                                    elide: Text.ElideRight
                                    color: Theme.t1
                                    font.pixelSize: Theme.px(13)
                                    font.weight: Font.Medium
                                }
                            }
                            background: Item {}
                        }
                        Fill {
                            visible: row.modelData.state.on
                            danger: true
                            text: "Turn off"
                            onClicked: panel.turnOff(row.modelData)
                        }
                        PanelButton {
                            // This computer's own row leaves Remove to its section above.
                            visible: !row.modelData.state.on && !(panel.stand.linkedHere && row.modelData.alias === panel.stand.alias)
                            text: "Remove"
                            pressedLook: panel.removingMachine === row.modelData.id
                            onClicked: panel.removingMachine = panel.removingMachine === row.modelData.id ? "" : row.modelData.id
                        }
                    }
                    // The confirmation is a row of its own, away from Remove (one removed a laptop by accident).
                    Box {
                        Layout.leftMargin: 16
                        Layout.rightMargin: 16
                        visible: panel.removingMachine === row.modelData.id && !row.modelData.state.on
                        Accessible.name: "Remove " + row.modelData.alias + "?"
                        Small {
                            color: Theme.t2
                            text: "Remove " + row.modelData.alias + " from this server? Its keys stop working immediately, and "
                                  + "agents cannot reach it until it is linked again at the computer."
                        }
                        Row {
                            spacing: 8
                            PanelButton { outlined: true; text: "Cancel"; onClicked: panel.removingMachine = "" }
                            Fill { danger: true; text: "Remove " + row.modelData.alias; onClicked: panel.removeMachine(row.modelData) }
                        }
                    }
                    Small {
                        Layout.leftMargin: 16
                        Layout.rightMargin: 16
                        Layout.bottomMargin: 6
                        text: A.machineStateText(row.modelData, panel.now)
                    }
                    Small {
                        Layout.leftMargin: 16
                        Layout.rightMargin: 16
                        Layout.bottomMargin: 6
                        visible: row.modelData.state.on && row.modelData.reach.length > 0
                        text: "Reachable from this computer: " + row.modelData.reach.join("; ")
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        visible: row.shown
                        spacing: 0
                        Small {
                            Layout.leftMargin: 16
                            Layout.bottomMargin: 6
                            visible: panel.history.length === 0
                            text: "No commands have run on this computer."
                        }
                        Repeater {
                            model: row.shown ? panel.history : []
                            delegate: ActivityRow {
                                required property var modelData
                                activity: modelData
                                alias: row.modelData.alias
                                chat: modelData.threadId === null ? undefined : panel.chatName(modelData.threadId)
                                onOpenRequested: (threadId) => panel.openChat(threadId)
                            }
                        }
                    }
                    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
                }
            }

            // —— Recent activity ——
            Label {
                Layout.leftMargin: 16
                Layout.topMargin: 12
                Layout.bottomMargin: 4
                text: "Recent activity"
                color: Theme.t2
                font.pixelSize: Theme.px(12)
                font.weight: Font.Medium
            }
            Small {
                Layout.leftMargin: 16
                Layout.bottomMargin: 12
                visible: panel.feed.length === 0
                text: "No activity since this panel was opened."
            }
            KeyedRepeater {
                items: panel.feed
                keyOf: (item) => item.record.machineId + " " + item.record.seq
                delegate: ActivityRow {
                    required property string json
                    readonly property var modelData: JSON.parse(json)
                    activity: modelData
                    alias: {
                        const found = panel.machines === null ? undefined : panel.machines.find((each) => each.id === modelData.record.machineId)
                        return found ? found.alias : undefined
                    }
                    chat: modelData.threadId === null ? undefined : panel.chatName(modelData.threadId)
                    onOpenRequested: (threadId) => panel.openChat(threadId)
                }
            }
        }
    }

    /** One thing that ran: its command line, where, when, how it ended; a link to its chat (its name, when known). */
    component ActivityRow: ColumnLayout {
        id: activityRow
        property var activity
        property var alias
        property var chat
        signal openRequested(string threadId)
        Layout.fillWidth: true
        Layout.leftMargin: 16
        Layout.rightMargin: 16
        Layout.bottomMargin: 8
        spacing: 2
        Label {
            Layout.fillWidth: true
            text: activityRow.activity.record.command
            wrapMode: Text.WrapAnywhere
            textFormat: Text.PlainText
            color: Theme.t1
            font.family: Theme.mono
            font.pixelSize: Theme.px(12)
        }
        Label {
            Layout.fillWidth: true
            text: A.activityMeta(activityRow.activity, activityRow.alias, activityRow.chat)
            wrapMode: Text.WordWrap
            color: Theme.t3
            font.pixelSize: Theme.px(12)
        }
        Label {
            Layout.fillWidth: true
            visible: !activityRow.activity.verified
            text: "The computer's signature could not be verified; this record may be inaccurate."
            wrapMode: Text.WordWrap
            color: Theme.bad
            font.pixelSize: Theme.px(12)
        }
        Label {
            visible: activityRow.activity.threadId !== null
            text: activityRow.chat === undefined ? "Open the chat" : "Open “" + activityRow.chat + "”"
            color: Theme.accentInk
            font.pixelSize: Theme.px(12)
            HoverHandler { cursorShape: Qt.PointingHandCursor }
            TapHandler { onTapped: activityRow.openRequested(activityRow.activity.threadId) }
        }
    }

    /** A paragraph of small grey words. */
    component Small: Label {
        Layout.fillWidth: true
        wrapMode: Text.WordWrap
        color: Theme.t3
        font.pixelSize: Theme.px(12)
    }
    component Note: Label {
        Layout.fillWidth: true
        Layout.leftMargin: 16
        Layout.rightMargin: 16
        Layout.bottomMargin: 8
        wrapMode: Text.WordWrap
        color: Theme.t3
        font.pixelSize: Theme.px(12)
    }
    component Heading: Label {
        Layout.topMargin: 4
        color: Theme.t2
        font.pixelSize: Theme.px(12)
        font.weight: Font.Medium
    }
    /** A bordered box holding one request, session or confirmation. */
    component Box: Rectangle {
        default property alias content: boxColumn.data
        Layout.fillWidth: true
        implicitHeight: boxColumn.implicitHeight + 16
        radius: Theme.radius(6)
        color: "transparent"
        border.color: Theme.l2
        ColumnLayout {
            id: boxColumn
            anchors.fill: parent
            anchors.margins: 8
            spacing: 4
        }
    }
    /** A filled button: the accent, red for one that takes something away, or outlined. */
    component Fill: Button {
        id: fill
        property bool danger: false
        property bool outlinedLook: false
        implicitHeight: 28
        leftPadding: 10
        rightPadding: 10
        // As the web app's buttons: half-faded while they cannot be used.
        opacity: enabled ? 1 : 0.5
        Accessible.name: text
        contentItem: Label {
            text: fill.text
            color: fill.outlinedLook ? Theme.t1 : fill.danger ? Theme.bad : "#ffffff"
            font.pixelSize: Theme.px(12)
            font.weight: Font.Medium
            wrapMode: Text.WordWrap
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        // The web's destructive button is the bad colour as a light tint under its readable shade.
        background: Rectangle {
            radius: Theme.radius(6)
            color: fill.outlinedLook ? (fill.hovered ? Theme.l1 : "transparent")
                 : fill.danger ? Qt.rgba(Theme.badBase.r, Theme.badBase.g, Theme.badBase.b, fill.hovered || fill.down ? 0.2 : 0.1)
                 : (fill.down ? Qt.darker(Theme.accentFill, 1.15) : Theme.accentFill)
            border.color: fill.outlinedLook ? Theme.l3 : "transparent"
        }
    }
    /** A labelled row of one-click lengths. */
    component Lengths: ColumnLayout {
        id: lengthsRow
        property string label
        property var lengths: []
        signal picked(int minutes)
        Layout.fillWidth: true
        spacing: 4
        Label { text: lengthsRow.label; color: Theme.t3; font.pixelSize: Theme.px(12) }
        Flow {
            Layout.fillWidth: true
            spacing: 6
            Repeater {
                model: lengthsRow.lengths
                delegate: PanelButton {
                    required property var modelData
                    outlined: true
                    text: A.lengthText(modelData)
                    enabled: lengthsRow.enabled
                    onClicked: lengthsRow.picked(modelData)
                }
            }
        }
    }

    function esc(text) {
        return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    }
}
