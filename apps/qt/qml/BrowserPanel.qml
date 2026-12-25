import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "browser.mjs" as Browser
import "signin.mjs" as SignIn
import "pressed.mjs" as Pressed

ScrollView {
    id: panel
    readonly property Item wheel: SmoothScroll { parent: panel; anchors.fill: parent; z: 10; flickable: panel.contentItem as Flickable }
    objectName: "browser-panel"
    required property var session
    contentWidth: availableWidth
    clip: true

    property var statusValue: null
    property string problem: ""
    property string chosen: "off"
    property string shownId: ""
    property string pickedId: ""
    property double pickedAt: 0
    property string address: ""
    property bool starting: false
    property bool openingPage: false
    property string pendingAddress: ""
    property bool editingAddress: false

    PortCalls {
        id: calls
    }

    function readStatus() {
        calls.call("A0.browser", "status", {}, (answer) => {
            statusValue = answer
            const closing = Pressed.pressesOf(session.presses, "pages")
            chosen = answer.target
            problem = ""
            const tabs = Pressed.pressedItems(answer.app.tabs, closing)
            const front = answer.app.front
            if (pickedId !== "" && tabs.some((page) => page.id === pickedId) && front !== pickedId && Date.now() - pickedAt <= 3000) {
                shownId = pickedId
            } else if (front !== null && tabs.some((page) => page.id === front)) {
                shownId = front
                if (front === pickedId) pickedId = ""
            } else {
                if (pickedId !== "" && !tabs.some((page) => page.id === pickedId)) pickedId = ""
                shownId = shownId !== "" && tabs.some((page) => page.id === shownId) ? shownId : (tabs[0] ? tabs[0].id : "")
                if (shownId !== "")
                    calls.call("A0.browser", "show", { id: shownId }, () => {}, (words) => problem = words)
            }
            syncAddress()
            watchShown()
        }, (words) => {
            problem = words.indexOf("not_found") !== -1
                ? "This server has no browser yet: it needs the app's next update."
                : "Could not reach the app's browser: " + words
        })
    }
    /** The browser's pages; one being closed is gone from the press on, until the list is read without it. */
    readonly property var tabs: statusValue === null ? [] : Pressed.pressedItems(statusValue.app.tabs, Pressed.pressesOf(session.presses, "pages"))
    function shownTab() { return tabs.find((page) => page.id === shownId) ?? null }
    function closePage(id) {
        calls.press({ kind: "pages", on: id, makes: { gone: true }, steps: [["A0.browser", "close", { id: id }]], read: ["A0.browser", "status", {}] }, (answer) => {
            if (answer !== null) statusValue = answer
            readStatus()
        }, (words) => problem = words)
        syncAddress()
        watchShown()
    }
    function syncAddress() {
        const page = shownTab()
        if (!editingAddress) address = page === null || page.url === "about:blank" ? "" : page.url
    }
    function watchShown() {
        const page = shownTab()
        if (page === null) session.unwatchBrowserTab()
        else session.watchBrowserTab(page.id)
    }
    function act(port, method, args) {
        calls.call(port, method, args, () => {}, (words) => problem = words)
    }
    function isAppComputer() {
        return SignIn.besideServer(panel.session.server)
    }
    function choose(target) {
        chosen = target
        calls.call("A0.browser", "setTarget", { target: target }, (answer) => {
            statusValue = answer
            chosen = answer.target
            problem = ""
        }, (words) => { problem = words; if (statusValue !== null) chosen = statusValue.target })
    }
    function newPage() {
        address = ""
        editingAddress = true
        openingPage = true
        pendingAddress = ""
        calls.call("A0.browser", "open", { url: "" }, (answer) => {
            openingPage = false
            shownId = answer.id
            pickedId = answer.id
            pickedAt = Date.now()
            watchShown()
            if (pendingAddress !== "") {
                act("A0.browser", "go", { id: answer.id, to: { kind: "url", url: pendingAddress } })
                pendingAddress = ""
            } else addressField.forceActiveFocus()
        }, (words) => { problem = words; openingPage = false; editingAddress = false })
    }
    function navigate(to) {
        const page = shownTab()
        if (page === null) {
            if (to.kind === "url") act("A0.browser", "open", { url: to.url })
            return
        }
        act("A0.browser", "go", { id: page.id, to: to })
    }
    onVisibleChanged: {
        session.followBrowser("panel", visible)
        if (visible) readStatus()
        else session.unwatchBrowserTab()
    }
    Component.onCompleted: if (visible) { session.followBrowser("panel", true); readStatus() }
    Connections {
        target: panel.session
        function onBrowserChanged() { if (panel.visible) panel.readStatus() }
        function onStateChanged() {
            if (panel.visible && panel.session.state === "connected") {
                panel.session.unwatchBrowserTab()
                panel.session.followBrowser("panel", true)
                panel.readStatus()
            }
        }
    }

    ColumnLayout {
        width: panel.availableWidth
        spacing: 0
        Label {
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            visible: panel.statusValue === null
            text: panel.problem !== "" ? panel.problem : "Looking for the app's browser…"
            WaitProbe { name: "browser"; screen: "browser"; waiting: panel.problem === "" && panel.statusValue === null }
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.WordWrap
        }
        Label {
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 8
            visible: panel.problem !== "" && panel.statusValue !== null
            text: panel.problem
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            wrapMode: Text.WordWrap
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            spacing: 6
            visible: panel.statusValue !== null
            Label { text: "Chats use"; color: Theme.t2; font.pixelSize: Theme.px(12) }
            // Three equal columns as wide as the panel, in one frame: a name too long for its column takes two lines.
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: choices.implicitHeight + 6
                radius: Theme.radius(8)
                color: "transparent"
                border.color: Theme.l2
            RowLayout {
                id: choices
                anchors.fill: parent
                anchors.margins: 3
                spacing: 2
                Repeater {
                    model: [
                        { id: "off", text: "omp's hidden one" },
                        { id: "app", text: "The one shown here" },
                        { id: "edge", text: "Your own browser" }
                    ]
                    delegate: PanelButton {
                        id: choiceButton
                        required property var modelData
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        Layout.preferredWidth: 1
                        text: modelData.text
                        pressedLook: panel.chosen === modelData.id
                        enabled: panel.statusValue !== null && (modelData.id !== "app" || panel.statusValue.app.available)
                        implicitHeight: Math.max(28, choiceLabel.implicitHeight + 8)
                        leftPadding: 6
                        rightPadding: 6
                        contentItem: Label {
                            id: choiceLabel
                            text: choiceButton.text
                            color: choiceButton.pressedLook || choiceButton.hovered ? Theme.t1 : Theme.t3
                            font.pixelSize: Math.round(Theme.control)
                            font.letterSpacing: Theme.tight(Theme.control)
                            font.weight: Font.Medium
                            horizontalAlignment: Text.AlignHCenter
                            verticalAlignment: Text.AlignVCenter
                            wrapMode: Text.WordWrap
                            elide: Text.ElideNone
                        }
                        onClicked: panel.choose(modelData.id)
                    }
                }
            }
            }
            Label {
                Layout.fillWidth: true
                text: panel.chosen === "off"
                    ? "A browser omp runs out of sight on the app's computer, signed in to nothing."
                    : panel.chosen === "app"
                      ? "The browser below, on the app's computer: sign in to sites in it, and watch chats use it or take over."
                      : "The browser on your own computer: Chrome, Edge or another Chromium browser with omp's relay extension, signed in as you."
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.WordWrap
            }
        }
        Rectangle { visible: panel.statusValue !== null; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        ColumnLayout {
            id: edgeSection
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 8
            visible: panel.statusValue !== null && (panel.chosen === "edge" || panel.statusValue.edge.problem !== null)
            Label {
                Layout.fillWidth: true
                text: {
                    if (panel.statusValue === null) return ""
                    const edge = panel.statusValue.edge
                    if (edge.problem !== null) return edge.problem
                    if (edge.connected) return "Connected: " + Browser.browserName(edge.browser)
                        + (edge.carried ? ", from another computer" : "") + ". Chats drive its tabs; the ones they open are grouped as \"omp\"."
                    if (!edge.running) return "No relay is running."
                    if (panel.isAppComputer()) return "Waiting for your browser. On this computer, open Chrome or Edge with omp's extension: it joins on its own (set it up once with omp browser-relay install)."
                    return ""
                }
                color: panel.statusValue !== null && panel.statusValue.edge.problem !== null ? Theme.bad : Theme.t2
                font.pixelSize: Theme.px(12)
                wrapMode: Text.WordWrap
            }
            Repeater {
                model: panel.statusValue === null ? [] : panel.statusValue.edge.tabs
                delegate: ColumnLayout {
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 2
                    Label { Layout.fillWidth: true; text: modelData.title || modelData.url; color: modelData.active ? Theme.t1 : Theme.t2; elide: Text.ElideRight; font.pixelSize: Theme.px(12) }
                    Label { Layout.fillWidth: true; text: modelData.url; color: Theme.t3; elide: Text.ElideRight; font.pixelSize: Theme.px(12) }
                }
            }
            PanelButton {
                visible: panel.statusValue !== null && !panel.statusValue.edge.running
                text: "Start the relay"
                raised: true
                onClicked: panel.choose("edge")
            }
            Label {
                Layout.fillWidth: true
                visible: panel.statusValue !== null && panel.statusValue.edge.running && !panel.statusValue.edge.connected
                text: "Your browser needs omp's extension (Chrome, Edge or another Chromium browser), set up on its computer with omp browser-relay install. Chats drive its tabs: put the extension in a profile of its own, signed in only to the sites chats should reach."
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.WordWrap
            }
            Label {
                Layout.fillWidth: true
                visible: panel.statusValue !== null && panel.chosen === "edge"
                text: "Chats use it until another browser is chosen here, or you stop."
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.WordWrap
            }
            Label {
                Layout.fillWidth: true
                visible: panel.statusValue !== null && panel.statusValue.edge.running && !panel.statusValue.edge.connected && !panel.isAppComputer() && panel.session.relayCarrying !== "on"
                text: "Waiting for your browser. Use the browser on this computer: this desktop app carries its relay extension to the app, as a paired device."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.WordWrap
            }
            PanelButton {
                visible: panel.statusValue !== null && panel.statusValue.edge.running && !panel.statusValue.edge.connected && !panel.isAppComputer() && panel.session.relayCarrying !== "on"
                text: panel.session.relayCarrying === "starting" ? "Connecting…" : "Use this computer's browser"
                raised: true
                enabled: panel.session.relayCarrying !== "starting"
                onClicked: panel.session.relayCarry("")
            }
            Label {
                Layout.fillWidth: true
                visible: panel.statusValue !== null && panel.statusValue.edge.running && !panel.statusValue.edge.connected && !panel.isAppComputer() && panel.session.relayCarrying === "on"
                text: "This desktop app carries your browser to the app: open the browser with omp's relay extension on this computer."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.WordWrap
            }
            Label {
                Layout.fillWidth: true
                visible: panel.session.relayProblem !== "" && !panel.isAppComputer()
                text: panel.session.relayProblem
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                wrapMode: Text.WordWrap
            }
            PanelButton {
                visible: panel.statusValue !== null && panel.chosen === "edge"
                text: "Stop using your browser"
                raised: true
                onClicked: {
                    panel.choose("off")
                    panel.session.relayStop()
                }
            }
        }
        // Before the app's browser runs: what it is and Start (the web's `!app.running` block). It showed only while it
        // ran, so Start was never offered (live test, round 12).
        ColumnLayout {
            Layout.fillWidth: true
            visible: panel.statusValue !== null && !panel.statusValue.app.running
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 8
            Label {
                Layout.fillWidth: true
                text: panel.statusValue === null ? "" : panel.statusValue.app.available
                    ? "The app's own browser runs on the server's machine: you sign in to your sites in it, and your chats can use it."
                    : (panel.statusValue.app.problem || "The app's browser is not available here.")
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                wrapMode: Text.WordWrap
            }
            PanelButton {
                visible: panel.statusValue !== null && panel.statusValue.app.available
                enabled: !panel.starting
                primary: true
                text: panel.starting ? "Starting…" : "Start the browser"
                onClicked: {
                    panel.starting = true
                    calls.call("A0.browser", "start", {}, (answer) => { panel.statusValue = answer; panel.starting = false; panel.problem = "" }, (words) => { panel.problem = words; panel.starting = false })
                }
            }
        }
        ColumnLayout {
            visible: panel.statusValue !== null && panel.statusValue.app.running
            spacing: 0
            RowLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 16
                Layout.rightMargin: 8
                Label { text: "The app's browser"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 4
                    Repeater {
                        model: panel.tabs
                        delegate: RowLayout {
                            required property var modelData
                            spacing: 2
                            PanelButton {
                                text: modelData.title || modelData.url || "New page"
                                choice: true
                                pressedLook: modelData.id === panel.shownId
                                onClicked: {
                                    panel.shownId = modelData.id
                                    panel.pickedId = modelData.id
                                    panel.pickedAt = Date.now()
                                    panel.watchShown()
                                    panel.syncAddress()
                                    panel.act("A0.browser", "show", { id: modelData.id })
                                }
                            }
                            PanelButton { text: "×"; tip: "Close " + (modelData.title || "the page"); onClicked: panel.closePage(modelData.id) }
                        }
                    }
                    PanelButton {
                        text: "+"
                        tip: "New page"
                        onClicked: panel.newPage()
                    }
                }
            }
            RowLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 8
                Layout.rightMargin: 8
                spacing: 4
                PanelButton { text: "‹"; tip: "Back"; enabled: panel.shownId !== ""; onClicked: panel.navigate({ kind: "back" }) }
                PanelButton { text: "›"; tip: "Forward"; enabled: panel.shownId !== ""; onClicked: panel.navigate({ kind: "forward" }) }
                PanelButton { text: "↻"; tip: "Reload"; enabled: panel.shownId !== ""; onClicked: panel.navigate({ kind: "reload" }) }
                AppField {
                    id: addressField
                    Layout.fillWidth: true
                    text: panel.address
                    placeholderText: "Type an address"
                    Accessible.name: "Address"
                    font.pixelSize: Theme.px(12)
                    onActiveFocusChanged: panel.editingAddress = activeFocus
                    onTextEdited: panel.address = text
                    onAccepted: {
                        const value = text.trim()
                        if (value !== "") {
                            if (panel.openingPage) panel.pendingAddress = value
                            else panel.navigate({ kind: "url", url: value })
                        }
                        focus = false
                    }
                }
            }
            Label {
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.margins: 16
                Layout.topMargin: 12
                Layout.bottomMargin: 12
                visible: panel.shownTab() === null
                text: panel.tabs.length === 0 ? "No page is open." : ""
                color: Theme.t3
                font.pixelSize: Theme.px(13)
            }
            LiveView {
                Layout.fillWidth: true
                Layout.fillHeight: true
                visible: panel.shownTab() !== null
                session: panel.session
                page: panel.shownTab() === null ? "" : panel.shownId
                title: panel.shownTab() === null ? "" : panel.shownTab().title
                onFailed: (words) => panel.problem = words
            }
        }
    }
}
