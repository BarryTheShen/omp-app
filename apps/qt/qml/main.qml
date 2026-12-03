import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "meaning.mjs" as Meaning

// omp app's desktop window: pairing while this computer has no server, else the chat list (the web app's sidebar:
// `sidebar/Sidebar.tsx`, its sizes and colours) beside the chat. Colours are the web app's theme tokens (`Theme`).
ApplicationWindow {
    id: root
    width: 1200
    height: 800
    minimumWidth: 640
    minimumHeight: 420
    visible: true
    title: "omp app"
    color: Theme.page
    palette.link: Theme.accentInk
    palette.highlight: Theme.accentFill
    palette.highlightedText: "#ffffff"
    // Tooltips in the theme (Qt's own style draws them light).
    palette.toolTipBase: Theme.raise
    palette.toolTipText: Theme.t1

    Session {
        id: session
        Component.onCompleted: start()
    }

    readonly property bool paired: session.state !== "unpaired" && session.state !== "pairing"
                                   && session.state !== "starting" && session.state !== ""
    readonly property var chats: {
        try {
            return JSON.parse(session.chats || "[]")
        } catch (error) {
            return []
        }
    }
    // The search by meaning for the words in the chat list's search, while it answers those words.
    readonly property var meaning: {
        try {
            const found = session.meaning === "" ? null : JSON.parse(session.meaning)
            return found !== null && found.query === search.text.trim() ? found : null
        } catch (error) {
            return null
        }
    }
    Timer {
        id: meaningPause
        interval: Meaning.MEANING_PAUSE_MS
        onTriggered: session.searchByMeaning(search.text)
    }
    // The session as the chat view takes it (inside that view, `session` names its own property).
    readonly property var appSession: session
    // The keys go where the window shows: the message box once paired, the address field when pairing. A hidden
    // field keeps active focus in Qt Quick, so without this what was typed after pairing went into the hidden code field
    // and its Enter paired again (found by tests/ui/pair-and-list.sh).
    onPairedChanged: if (paired) chatView.focusBox()
    Shortcut {
        sequences: ["Ctrl+K"]
        enabled: root.paired
        onActivated: search.forceActiveFocus()
    }
    Shortcut {
        sequences: ["Ctrl+N"]
        enabled: root.paired
        onActivated: session.newChat()
    }
    // The side panel, as the web app's Ctrl+Alt+B.
    property bool sidePanel: false
    Shortcut {
        sequences: ["Ctrl+Alt+B"]
        enabled: root.paired
        onActivated: root.sidePanel = !root.sidePanel
    }

    // —— Pairing ——
    Item {
        anchors.fill: parent
        visible: !root.paired

        Rectangle {
            anchors.centerIn: parent
            width: Math.min(400, parent.width - 48)
            height: pairColumn.implicitHeight + 48
            radius: 12
            color: Theme.card
            border.color: Theme.l2

            ColumnLayout {
                id: pairColumn
                anchors.fill: parent
                anchors.margins: 24
                spacing: 12

                Label {
                    text: session.state === "starting" ? "omp app" : "Pair with your server"
                    color: Theme.t1
                    font.pixelSize: 18
                    font.weight: Font.DemiBold
                }
                Label {
                    Layout.fillWidth: true
                    visible: session.state !== "starting"
                    text: "Make a one-time code on the server with omp-app pair, or in Settings → Devices on a paired device."
                    color: Theme.t2
                    font.pixelSize: Theme.body
                    wrapMode: Text.WordWrap
                }
                AppField {
                    id: address
                    Layout.fillWidth: true
                    visible: session.state !== "starting"
                    placeholderText: "Server address"
                    Accessible.name: "Server address"
                    onAccepted: code.forceActiveFocus()
                    // The pairing screen starts in its first field, so the address can be typed at once.
                    onVisibleChanged: if (visible) forceActiveFocus()
                }
                AppField {
                    id: code
                    Layout.fillWidth: true
                    visible: session.state !== "starting"
                    placeholderText: "One-time code"
                    Accessible.name: "One-time code"
                    font.family: Theme.mono
                    onAccepted: if (!root.paired) pairButton.clicked()
                }
                Label {
                    Layout.fillWidth: true
                    visible: session.problem !== ""
                    text: session.problem
                    color: Theme.bad
                    font.pixelSize: Theme.body
                    wrapMode: Text.WordWrap
                }
                Button {
                    id: pairButton
                    Layout.fillWidth: true
                    visible: session.state !== "starting"
                    enabled: !root.paired && session.state !== "pairing" && address.text.trim() !== "" && code.text.trim() !== ""
                    text: session.state === "pairing" ? "Pairing…" : "Pair"
                    Accessible.name: "Pair"
                    onClicked: session.pairWithCode(address.text, code.text)
                    contentItem: Label {
                        text: pairButton.text
                        color: pairButton.enabled ? "#ffffff" : Theme.t3
                        font.pixelSize: Theme.body
                        font.weight: Font.Medium
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        implicitHeight: 36
                        radius: 8
                        color: pairButton.enabled ? (pairButton.down ? Qt.darker(Theme.accentFill, 1.15) : Theme.accentFill)
                                                  : Theme.chip
                    }
                }
            }
        }
    }

    // —— Chat list and chat ——
    RowLayout {
        anchors.fill: parent
        visible: root.paired
        spacing: 0

        Rectangle {
            id: sidebar
            Layout.fillHeight: true
            Layout.preferredWidth: 244
            color: Theme.page

            ColumnLayout {
                anchors.fill: parent
                anchors.margins: 8
                spacing: 4

                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.topMargin: 4
                    text: session.folder === "" ? "omp app" : session.folder.split("/").filter(p => p !== "").pop()
                    color: Theme.t1
                    font.pixelSize: Theme.title
                    font.weight: Font.DemiBold
                    elide: Text.ElideRight
                    ToolTip.visible: folderHover.hovered && session.folder !== ""
                    ToolTip.text: session.folder
                    HoverHandler { id: folderHover }
                }

                // New chat: the next message starts one in the launch folder.
                Rectangle {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 32
                    radius: 6
                    color: newHover.hovered ? Theme.l1 : "transparent"
                    Accessible.role: Accessible.Button
                    Accessible.name: "New chat"
                    HoverHandler { id: newHover }
                    TapHandler { onTapped: session.newChat() }
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 8
                        Label { text: "+"; color: Theme.t2; font.pixelSize: 15 }
                        Label {
                            Layout.fillWidth: true
                            text: "New chat"
                            color: newHover.hovered ? Theme.t1 : Theme.t2
                            font.pixelSize: 13
                        }
                        Label { text: "Ctrl+N"; color: Theme.t4; font.pixelSize: 11 }
                    }
                }

                // The search: the web app's box (h-8, rounded-md, its glass's colour on focus).
                Rectangle {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 32
                    radius: 6
                    color: search.activeFocus ? Theme.l1 : "transparent"
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 8
                        Label { text: "⌕"; color: Theme.t3; font.pixelSize: 14 }
                        TextField {
                            id: search
                            Layout.fillWidth: true
                            placeholderText: "Search chats"
                            Accessible.name: "Search chats"
                            color: Theme.t1
                            placeholderTextColor: Theme.t3
                            font.pixelSize: 13
                            background: null
                            padding: 0
                            Keys.onEscapePressed: text = ""
                            onTextChanged: {
                                if (text.trim() === "") session.searchByMeaning("")
                                else meaningPause.restart()
                            }
                        }
                    }
                }

                ListView {
                    id: chatList
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    spacing: 0
                    boundsBehavior: Flickable.StopAtBounds
                    model: {
                        const query = search.text.trim().toLowerCase()
                        return query === "" ? root.chats
                                            : root.chats.filter(chat => chat.title.toLowerCase().includes(query))
                    }
                    ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: 8 }
                    delegate: Rectangle {
                        id: row
                        required property var modelData
                        readonly property bool selected: modelData.id === session.chatId
                        width: ListView.view.width
                        height: 32
                        radius: 6
                        color: selected ? Theme.l2 : rowHover.hovered ? Theme.l1 : "transparent"
                        Accessible.role: Accessible.Button
                        Accessible.name: modelData.title

                        HoverHandler { id: rowHover }
                        TapHandler { onTapped: session.openChat(row.modelData.id, row.modelData.sessionFile || "") }

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 8
                            anchors.rightMargin: 8
                            spacing: 8
                            Rectangle {
                                visible: row.modelData.running
                                width: 6
                                height: 6
                                radius: 3
                                color: Theme.live
                            }
                            Label {
                                Layout.fillWidth: true
                                text: row.modelData.title
                                color: row.selected || rowHover.hovered ? Theme.t1 : Theme.t2
                                font.pixelSize: 13
                                elide: Text.ElideRight
                            }
                        }
                    }
                    Label {
                        anchors.centerIn: parent
                        visible: chatList.count === 0 && !(root.meaning !== null && root.meaning.kind === "found" && root.meaning.matches.length > 0)
                        text: search.text.trim() !== "" ? "No chat's title has \"" + search.text.trim() + "\"."
                                                        : session.state === "connected" ? "No chats here yet." : ""
                        color: Theme.t3
                        font.pixelSize: 12
                    }
                    // Under the title matches, the chats whose talk is closest in meaning to the words, each with the
                    // passage that matched and its folder; a chat the titles already show is not listed again
                    // (`ByMeaning` of the web app's `Sidebar.tsx`).
                    footer: ColumnLayout {
                        readonly property var found: root.meaning
                        readonly property var shownByTitle: new Set(chatList.model.map((chat) => chat.id))
                        readonly property var matches: found !== null && found.kind === "found" ? found.matches.filter((match) => !shownByTitle.has(match.threadId)) : []
                        width: chatList.width
                        spacing: 2
                        Label {
                            Layout.fillWidth: true
                            visible: parent.found !== null && parent.found.kind !== "found"
                            topPadding: 16
                            leftPadding: 8
                            text: parent.found === null ? ""
                                : parent.found.kind === "searching" ? "Searching by meaning…"
                                : parent.found.kind === "off" ? "Search by meaning is off."
                                : parent.found.kind === "failed" ? "Search by meaning failed: " + parent.found.message : ""
                            color: Theme.t3
                            font.pixelSize: 12
                            wrapMode: Text.Wrap
                        }
                        Label {
                            visible: parent.matches.length > 0
                            topPadding: 12
                            leftPadding: 8
                            bottomPadding: 2
                            text: "By meaning"
                            color: Theme.t3
                            font.pixelSize: 11
                            font.weight: Font.Medium
                        }
                        Repeater {
                            model: parent.matches
                            Rectangle {
                                id: meaningRow
                                required property var modelData
                                Layout.fillWidth: true
                                implicitHeight: meaningColumn.implicitHeight + 8
                                radius: 6
                                color: modelData.threadId === session.chatId ? Theme.l2 : meaningHover.hovered ? Theme.l1 : "transparent"
                                Accessible.role: Accessible.Button
                                Accessible.name: modelData.title === "" ? "Untitled chat" : modelData.title
                                HoverHandler { id: meaningHover }
                                TapHandler { onTapped: session.openChat(meaningRow.modelData.threadId, meaningRow.modelData.sessionFile) }
                                ColumnLayout {
                                    id: meaningColumn
                                    x: 8
                                    y: 4
                                    width: parent.width - 16
                                    spacing: 1
                                    Label {
                                        Layout.fillWidth: true
                                        text: meaningRow.modelData.title === "" ? "Untitled chat" : meaningRow.modelData.title
                                        color: meaningHover.hovered ? Theme.t1 : Theme.t2
                                        font.pixelSize: 13
                                        elide: Text.ElideRight
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        textFormat: Text.StyledText
                                        text: Meaning.styled(Meaning.snippet(meaningRow.modelData.passage, search.text))
                                        color: Theme.t3
                                        font.pixelSize: 11
                                        wrapMode: Text.Wrap
                                        maximumLineCount: 2
                                        elide: Text.ElideRight
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        text: meaningRow.modelData.folder.split("/").filter((part) => part !== "").pop() ?? meaningRow.modelData.folder
                                        color: Theme.t3
                                        font.pixelSize: 10
                                        elide: Text.ElideRight
                                    }
                                }
                            }
                        }
                    }
                }

                // Where the link stands: connected, trying again, or why it is down.
                RowLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    spacing: 6
                    Rectangle {
                        width: 6
                        height: 6
                        radius: 3
                        color: session.state === "connected" ? Theme.ok
                             : session.state === "connecting" ? Theme.warn : Theme.bad
                    }
                    Label {
                        Layout.fillWidth: true
                        text: session.state === "connected" ? session.server.replace(/^https?:\/\//, "")
                            : session.state === "connecting" ? "Connecting…"
                            : (session.problem !== "" ? session.problem : "Offline")
                        color: Theme.t3
                        font.pixelSize: 12
                        elide: Text.ElideRight
                        ToolTip.visible: statusHover.hovered
                        ToolTip.text: session.problem !== "" ? session.problem : session.server
                        HoverHandler { id: statusHover }
                    }
                    ToolButton {
                        id: serverButton
                        text: "⋯"
                        Accessible.name: "Server menu"
                        onClicked: serverMenu.open()
                        implicitWidth: 24
                        implicitHeight: 24
                        // The web app's small icon button: no fill until hovered (`hover:bg-l1`), its mark in t3.
                        contentItem: Label {
                            text: serverButton.text
                            color: serverButton.hovered ? Theme.t1 : Theme.t3
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            radius: 4
                            color: serverButton.hovered ? Theme.l1 : "transparent"
                        }
                        Menu {
                            id: serverMenu
                            MenuItem {
                                text: "Forget this server"
                                onTriggered: session.forget()
                            }
                        }
                    }
                }
            }
        }

        ChatView {
            id: chatView
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            Layout.rightMargin: 8
            session: root.appSession
        }

        // The side panel (Workbench), beside the chat.
        Rectangle {
            Layout.fillHeight: true
            Layout.preferredWidth: 360
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            visible: root.sidePanel
            radius: 10
            color: Theme.panel
            border.color: Theme.l2
            Workbench {
                id: workbench
                anchors.fill: parent
                anchors.margins: 1
                session: root.appSession
            }
        }

        // The side panel's opener along the window's right edge: one button per panel; a click shows the panel on it, or
        // hides it when it shows that one already. Workbench's counts what waits on you there, amber, and lights up in
        // the accent for news (`PanelRail.tsx`).
        ColumnLayout {
            Layout.fillHeight: true
            Layout.preferredWidth: 40
            Layout.topMargin: 8
            spacing: 4
            ToolButton {
                id: workbenchButton
                readonly property string lit: workbench.waitingCount > 0 ? "waits" : workbench.newCount > 0 ? "news" : "quiet"
                Layout.alignment: Qt.AlignHCenter
                implicitWidth: 32
                implicitHeight: 32
                Accessible.name: lit === "waits" ? "Workbench, " + workbench.waitingCount + " waiting for you"
                               : lit === "news" ? "Workbench, " + workbench.newCount + " with news" : "Workbench"
                Accessible.checked: root.sidePanel
                ToolTip.visible: hovered
                ToolTip.text: Accessible.name + "  Ctrl+Alt+B"
                onClicked: root.sidePanel = !root.sidePanel
                contentItem: Label {
                    text: "☷"
                    color: workbenchButton.lit === "waits" ? Theme.warn : workbenchButton.lit === "news" ? Theme.accentInk
                         : root.sidePanel || workbenchButton.hovered ? Theme.t1 : Theme.t3
                    font.pixelSize: 17
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle { radius: 8; color: root.sidePanel ? Theme.l2 : workbenchButton.hovered ? Theme.l1 : "transparent" }
                Rectangle {
                    visible: workbench.waitingCount > 0
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: -2
                    width: Math.max(14, count.implicitWidth + 6)
                    height: 14
                    radius: 7
                    color: Theme.warn
                    Label {
                        id: count
                        anchors.centerIn: parent
                        text: workbench.waitingCount
                        color: Theme.page
                        font.pixelSize: 9
                        font.weight: Font.Bold
                    }
                }
            }
            Item { Layout.fillHeight: true }
        }
    }

    // A text field in the theme's colours (Qt's own style draws light fields).
    component AppField: TextField {
        color: Theme.t1
        placeholderTextColor: Theme.t3
        selectionColor: Theme.accentFill
        selectedTextColor: "#ffffff"
        font.pixelSize: Theme.body
        leftPadding: 10
        rightPadding: 10
        background: Rectangle {
            implicitHeight: 36
            radius: 8
            color: Theme.panel
            border.color: parent.activeFocus ? Theme.accent : Theme.l3
        }
    }
}
