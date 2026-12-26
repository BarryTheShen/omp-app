import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "ports.mjs" as P
import "pressed.mjs" as Pressed

// Ports, as the web's (`panels/ports/PortsPanel.tsx`): the services listening on the server's machine and the pages
// shared from it. A shared one opens on this device through a one-time link (made again every 45 s and after each use,
// as `shares/link.ts` keeps it); any other is shared with a click, except those on the never-share list. The chats'
// services and the shared ones come first; every other listening port folds away under "Other services on this machine".
ScrollView {
    id: panel
    readonly property Item wheel: SmoothScroll { parent: panel; anchors.fill: parent; z: 10; flickable: panel.contentItem as Flickable }
    required property var session
    /** Whether the panel shows: it reads the shares then, and again as they change. */
    property bool shown: false
    property bool showOthers: false
    /** Each shown share's one-time link: `{url, ended}` by its id (`url` empty while there is none). */
    property var links: ({})
    /** The share whose link was just copied, for a few seconds. */
    property string copiedId: ""
    property real now: Date.now()

    contentWidth: availableWidth
    clip: true

    function parsed(text) {
        try {
            return text === "" ? null : JSON.parse(text)
        } catch (error) {
            return null
        }
    }
    readonly property var read: parsed(session.shares)
    readonly property var whole: read !== null && read.list ? read.list : null
    readonly property var presses: Pressed.pressesOf(session.presses, "ports")
    /** With what was pressed since: a share stopped is gone. */
    readonly property var list: whole === null || presses.length === 0 ? whole
        : Object.assign({}, whole, { shares: Pressed.pressedItems(whole.shares, presses) })
    readonly property PortCalls calls: PortCalls {}
    /** Share, or stop a share: `done` says that it was, and the list is read again before the press lets go. */
    function act(on, makes, method, args, done) {
        calls.press({ kind: "ports", on: on, makes: makes, steps: [["A0.shares", method, args]], read: ["A0.shares", "list", {}] }, (listed) => {
            session.sharesSaid = JSON.stringify({ text: done, failed: false })
            if (listed !== null) session.shares = JSON.stringify({ list: listed })
        }, (words) => { session.sharesSaid = JSON.stringify({ text: words, failed: true }) })
    }
    function stop(id) { act(id, { gone: true }, "stop", { id: id }, "Stopped sharing.") }
    function share(port) { act("port " + port, { sharing: true }, "share", { port: port }, "Port " + port + " is shared.") }
    readonly property string problem: read !== null && read.problem ? P.listProblem(read.problem.code, read.problem.message) : ""
    readonly property var groups: list === null ? ({ ours: [], others: [], pages: [] }) : P.groupsOf(list)
    readonly property var said: parsed(session.sharesSaid)

    onShownChanged: {
        session.setSharesShown(shown)
        if (shown) session.readShares()
    }
    onListChanged: {
        now = Date.now()
        if (list === null) return
        // A share shown for the first time gets its link now.
        for (let at = 0; at < list.shares.length; at++) {
            const id = list.shares[at].id
            if (links[id] === undefined) makeLink(id)
        }
    }
    function makeLink(id) {
        setLink(id, "", false)
        session.makeShareLink(id)
    }
    function setLink(id, url, ended) {
        const next = Object.assign({}, links)
        next[id] = { url: url, ended: ended }
        links = next
    }
    // The ticket in a link was just taken: the next click needs a new one.
    function used(id) {
        makeLink(id)
    }
    Connections {
        target: panel.session
        function onShareLinkMade(id, url, ended) {
            if (panel.links[id] === undefined || panel.links[id].ended) return
            panel.setLink(id, url, ended)
        }
    }
    // A ticket counts for a minute: each link is made again before that.
    Timer {
        interval: 45000
        repeat: true
        running: panel.shown && panel.list !== null
        onTriggered: {
            for (const id in panel.links) if (!panel.links[id].ended) panel.session.makeShareLink(id)
        }
    }
    Timer {
        id: copiedFor
        interval: 4000
        onTriggered: panel.copiedId = ""
    }
    TextEdit { id: clipboard; visible: false }

    component Small: Label {
        Layout.fillWidth: true
        color: Theme.t3
        font.pixelSize: Theme.px(12)
        wrapMode: Text.Wrap
    }
    component Heading: Label {
        Layout.fillWidth: true
        Layout.leftMargin: 16
        Layout.topMargin: 12
        Layout.bottomMargin: 4
        color: Theme.t2
        font.pixelSize: Theme.px(12)
        font.weight: Font.Medium
    }
    // A shared service or page: Open (a one-time link for this device), Copy link, Stop sharing, and who opened it; once
    // the share ended, a line that says so instead.
    component SharedRow: ColumnLayout {
        id: sharedRow
        property var share: ({})
        readonly property var link: panel.links[share.id]
        readonly property bool ended: link !== undefined && link.ended
        readonly property string url: link === undefined ? "" : link.url
        Layout.fillWidth: true
        spacing: 4
        Small { visible: sharedRow.ended; text: P.endedWords(sharedRow.share) }
        Flow {
            visible: !sharedRow.ended
            Layout.fillWidth: true
            spacing: 6
            PanelButton {
                shape: "external-link"
                text: "Open"
                raised: true
                enabled: sharedRow.url !== ""
                onClicked: {
                    Qt.openUrlExternally(sharedRow.url)
                    panel.used(sharedRow.share.id)
                }
            }
            PanelButton {
                text: panel.copiedId === sharedRow.share.id ? "Copied: it works once, within a minute" : "Copy link"
                enabled: sharedRow.url !== ""
                onClicked: {
                    clipboard.text = sharedRow.url
                    clipboard.selectAll()
                    clipboard.copy()
                    clipboard.text = ""
                    panel.copiedId = sharedRow.share.id
                    copiedFor.restart()
                    panel.used(sharedRow.share.id)
                }
            }
            PanelButton {
                text: "Stop sharing"
                onClicked: panel.stop(sharedRow.share.id)
            }
        }
        Small { visible: !sharedRow.ended; text: P.openedWords(sharedRow.share) }
    }
    // A listening service: its port, program and how long it has run; Share, or what its share offers.
    component ServiceRow: ColumnLayout {
        id: serviceRow
        property var service: ({})
        readonly property var share: panel.list === null ? undefined : P.shareOf(panel.list, service)
        readonly property bool sharing: panel.presses.some((press) => press.on === "port " + service.port)
        /** Its share is being stopped: Share stands where Stop was, and waits, so that a double click never shares it again. */
        readonly property bool stopping: share === undefined && panel.whole !== null && P.shareOf(panel.whole, service) !== undefined
        Layout.fillWidth: true
        Layout.leftMargin: 16
        Layout.rightMargin: 16
        Layout.topMargin: 8
        spacing: 4
        Accessible.name: "Port " + service.port
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Label { text: serviceRow.service.port; color: Theme.t1; font.pixelSize: Theme.px(13); font.weight: Font.Medium }
            Label {
                Layout.fillWidth: true
                text: P.programWords(serviceRow.service)
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                elide: Text.ElideRight
            }
            Label {
                visible: text !== ""
                text: P.runningWords(serviceRow.service, panel.now)
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
        }
        Small { visible: serviceRow.service.threadId !== null; text: "Started by a chat" }
        Small { visible: serviceRow.service.neverShare; text: "Never shared: it is on the never-share list." }
        PanelButton {
            visible: !serviceRow.service.neverShare && serviceRow.share === undefined
            text: serviceRow.sharing ? "Sharing\u2026" : "Share"
            raised: true
            enabled: panel.list !== null && panel.list.address !== null && !serviceRow.sharing && !serviceRow.stopping
            onClicked: panel.share(serviceRow.service.port)
        }
        SharedRow {
            visible: !serviceRow.service.neverShare && serviceRow.share !== undefined
            share: serviceRow.share === undefined ? ({ id: "", kind: "service", automatic: false, openedBy: [] }) : serviceRow.share
        }
        Rectangle { Layout.fillWidth: true; Layout.topMargin: 4; implicitHeight: 1; color: Theme.l1 }
    }

    ColumnLayout {
        width: panel.availableWidth
        spacing: 0

        Label {
            visible: panel.list === null
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            text: panel.problem !== "" ? panel.problem : "Looking at the ports…"
            WaitProbe { name: "ports"; screen: "ports"; waiting: panel.problem === "" && panel.list === null }
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        ColumnLayout {
            visible: panel.list !== null
            Layout.fillWidth: true
            spacing: 0
            Small {
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                Layout.topMargin: 8
                Layout.bottomMargin: 8
                text: panel.list === null ? "" : P.addressNote(panel.list)
            }
            Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
            Label {
                visible: panel.said !== null
                Layout.fillWidth: true
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                Layout.topMargin: 8
                text: panel.said === null ? "" : panel.said.text
                color: panel.said !== null && panel.said.failed ? Theme.bad : Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            Heading { text: "Started by your chats, or shared" }
            Label {
                visible: panel.groups.ours.length === 0
                Layout.fillWidth: true
                Layout.leftMargin: 16
                Layout.rightMargin: 16
                Layout.topMargin: 4
                Layout.bottomMargin: 4
                text: "No chat has started a service, and nothing is shared."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            KeyedRepeater {
                items: panel.groups.ours
                keyOf: (item) => item.port
                delegate: ServiceRow {
                    required property string json
                    readonly property var modelData: JSON.parse(json)
                    service: modelData
                }
            }
            // A heading that opens: its words alone, no button's fill.
            ToolButton {
                id: others
                visible: panel.groups.others.length > 0
                leftPadding: 16
                rightPadding: 16
                topPadding: 12
                bottomPadding: 4
                background: Item {}
                contentItem: Row {
                    spacing: 4
                    Icon { anchors.verticalCenter: parent.verticalCenter; shape: "chevron-right"; size: 14; rotation: panel.showOthers ? 90 : 0; color: words.color }
                    Label { id: words; text: others.text; color: others.hovered ? Theme.t1 : Theme.t2; font.pixelSize: Theme.small; font.weight: Font.Medium }
                }
                text: "Other services on this machine (" + panel.groups.others.length + ")"
                Accessible.checked: panel.showOthers
                onClicked: panel.showOthers = !panel.showOthers
            }
            KeyedRepeater {
                items: panel.showOthers ? panel.groups.others : []
                keyOf: (item) => item.port
                delegate: ServiceRow {
                    required property string json
                    readonly property var modelData: JSON.parse(json)
                    service: modelData
                }
            }
            Heading { visible: panel.groups.pages.length > 0; text: "Pages" }
            KeyedRepeater {
                items: panel.groups.pages
                delegate: ColumnLayout {
                    id: pageRow
                    required property string json
                    readonly property var modelData: JSON.parse(json)
                    Layout.fillWidth: true
                    Layout.leftMargin: 16
                    Layout.rightMargin: 16
                    Layout.topMargin: 8
                    spacing: 4
                    Accessible.name: modelData.path === null ? "Page" : modelData.path
                    Label {
                        Layout.fillWidth: true
                        text: pageRow.modelData.path === null ? "" : pageRow.modelData.path
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                        elide: Text.ElideMiddle
                    }
                    SharedRow { share: pageRow.modelData }
                    Rectangle { Layout.fillWidth: true; Layout.topMargin: 4; implicitHeight: 1; color: Theme.l1 }
                }
            }
            Item { implicitHeight: 12 }
        }
    }
}
