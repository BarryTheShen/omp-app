import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "settings.mjs" as S
import "appsections.mjs" as AppSections

// Settings (Ctrl+,), as the web app's sheet (`apps/ui/src/settings/SettingsPage.tsx`): omp's settings by its tabs, each
// with how many this scope's file changes, the tab's lead and its sections; a search over every tab; and the scope,
// every folder's settings file or this folder's own. Values come from the server's config store (`session.config`,
// followed while the sheet is open); each change is written to the scope's file at once.
Popup {
    id: sheet
    /** The window's session, for sections that take it as a property (Voice input). */
    property var appSession: null
    /** The setup dialog, for the App tab's Set up line (an id is not a property of the sheet). */
    readonly property alias setupDialogRef: setupDialog
    // The open chat's folder, for "This folder"; empty when no chat is open.
    property string folder: ""
    /** The Model tab's "Roles and models…": Settings closes, and the Models dialog opens at the chat's role. */
    signal hubWanted(string role)
    /** The setup's Fine-tune with omp: this message starts the new chat. */
    signal interviewWanted(string text)
    property bool thisFolder: false
    property string tabId: ""
    property string query: ""
    // omp's settings list, read once.
    property var listed: null
    // The page's lines: a tab's head, its sections and rows, or a search's results. Rebuilt only when what shows
    // changes, so a value written does not rebuild the rows (or move the page); the rows that stay keep their items.
    property var all: []
    /** Those of them that are in the list by now (`grow`). */
    property var lines: []
    function lineKey(line) {
        const what = line.def ? line.def.key : line.tab ? line.tab.id || line.tab.label : line.id || line.text || ""
        return line.kind + " " + what
    }
    // What the last write came to: its row shows a failure.
    property var said: ({})

    readonly property string fileLayer: thisFolder ? "project" : "global"
    readonly property var config: session.config === "" ? null : JSON.parse(session.config)
    readonly property var entries: config !== null && config.entries ? config.entries : ({})
    /** The setup alone over the page, as the web's; what it reads and writes is followed while the sheet is closed too. */
    function openSetup() {
        prepare()
        if (!opened) session.followConfig("")
        setupDialog.open()
    }
    /** The settings a chat proposed, as the setup's plan of changes. */
    function reviewSetup(text) {
        if (setupDialog.opened) return
        setupDialog.proposal = text
        openSetup()
    }
    readonly property var shownDefs: listed === null ? [] : S.visible(listed.settings, entries)
    readonly property string shownKeys: shownDefs.map((def) => def.key).join(",")
    readonly property string needle: query.trim().toLowerCase()

    // An App section a search result opened (`appsections.mjs`, the web's list): the App page's line that holds it.
    readonly property var sectionLine: ({
        "version": "appVersion", "setup": "setup", "look": "look", "group-tools": "look", "themes": "look",
        "workspaces": "workspaces", "voice": "voice", "notifications": "notifications", "server": "server",
        "omp": "omp", "search": "meaning", "devices": "devices", "sharing": "sharing", "debug-log": "debugLog",
        "keys": "keys"
    })
    property string goTo: ""
    function openSection(id) {
        goTo = sectionLine[id] || ""
        tabId = "app"
        search.text = ""
    }

    /** omp's settings list, read ahead of the first opening (`main.qml`, once the app has rested) or at it. */
    function prepare() { if (listed === null) listed = JSON.parse(session.ompSettings()) }
    /** The first page is made a frame after the sheet itself: both in one held the window still for 0.2 s. */
    property bool filled: false
    Timer {
        id: fill
        interval: 16
        onTriggered: {
            sheet.filled = true
            sheet.layout()
        }
    }

    /** `keep`: the same page with other rows (a setting shows or hides the ones that depend on it) stays where it is. */
    function layout(keep) {
        if (!filled) return
        if (listed === null) { all = []; lines = []; return }
        const out = []
        if (needle !== "") {
            const found = shownDefs.filter((def) => S.matches(def, needle))
            // The App page's own sections first, each opening the page there (the web's search results).
            const sections = AppSections.appSectionsMatching(needle, false).filter((section) => sectionLine[section.id] !== undefined)
            if (found.length === 0 && sections.length === 0) out.push({ kind: "note", text: "No settings match “" + needle + "”." })
            if (sections.length > 0) {
                out.push({ kind: "found", text: "App" })
                for (const section of sections) out.push({ kind: "appLink", id: section.id, text: section.title })
            }
            for (const tab of listed.tabs) {
                const rows = found.filter((def) => def.tab === tab.id)
                if (rows.length === 0) continue
                out.push({ kind: "found", text: tab.label })
                for (const def of rows) out.push({ kind: "row", def: def })
            }
        } else if (tabId === "app") {
            // The app's own settings, before omp's tabs (the web's `AppPage.tsx`).
            out.push({ kind: "head", index: -1, tab: { label: "App", lead: "Its version, how it looks, the server it is connected to, the omp it runs, the devices paired with it, its debug log, and its keys." } },
                     { kind: "appVersion" }, { kind: "setup" }, { kind: "look" }, { kind: "workspaces" }, { kind: "voice" }, { kind: "notifications" }, { kind: "server" },
                     { kind: "omp" }, { kind: "meaning" }, { kind: "devices" }, { kind: "sharing" }, { kind: "debugLog" }, { kind: "keys" })
        } else {
            const index = listed.tabs.findIndex((tab) => tab.id === tabId)
            const tab = listed.tabs[Math.max(0, index)]
            out.push({ kind: "head", tab: tab, index: Math.max(0, index) })
            // The Providers tab opens with sign-in and omp's saved secrets, the Tools tab with omp's MCP servers,
            // before omp's settings (the web's).
            if (tab.id === "providers") out.push({ kind: "signIn" }, { kind: "searchKeys" }, { kind: "secrets" })
            if (tab.id === "tools") out.push({ kind: "mcp" })
            if (tab.id === "model") out.push({ kind: "roles" })
            for (const section of S.sections(tab, shownDefs.filter((def) => def.tab === tab.id))) {
                if (section.group !== null) out.push({ kind: "group", text: section.group })
                for (const def of section.defs) out.push({ kind: "row", def: def })
            }
        }
        all = out
        // Another page comes in from its top down, for 40 ms in each turn of the event loop: its sections in one go held the
        // window still for 0.2 s.
        lines = keep === true || goTo !== "" ? out : out.slice(0, 1)
        if (lines.length < all.length) growing.start()
        if (keep !== true) page.positionViewAtBeginning()
        // Kept until the App page itself is laid out: the search clears first, then the page comes.
        if (goTo !== "" && needle === "" && tabId === "app") {
            const at = out.findIndex((each) => each.kind === goTo)
            goTo = ""
            if (at >= 0) Qt.callLater(() => page.positionViewAtIndex(at, ListView.Beginning))
        }
    }
    function grow() {
        const began = Date.now()
        while (lines.length < all.length && Date.now() - began < 40) {
            // Those under what the list builds past its view cost nothing yet.
            const full = page.contentHeight > page.height + page.cacheBuffer
            lines = full ? all : all.slice(0, lines.length + 1)
            page.forceLayout()
        }
        if (lines.length < all.length) growing.start()
    }
    Timer { id: growing; interval: 1; onTriggered: sheet.grow() }
    function write(key, value) {
        said = ({})
        session.writeConfig(key, value)
    }
    function follow() {
        session.followConfig(thisFolder ? folder : "")
    }
    onTabIdChanged: layout()
    onNeedleChanged: layout()
    onShownKeysChanged: layout(true)
    onThisFolderChanged: follow()
    onFolderChanged: if (folder === "") thisFolder = false
    onOpened: {
        prepare()
        if (tabId === "") tabId = "app"
        query = ""
        search.text = ""
        follow()
        if (filled) layout()
        else fill.start()
        search.forceActiveFocus()
    }
    // It opens on the App page the next time, for every folder, as the web's does.
    onClosed: {
        thisFolder = false
        tabId = "app"
        session.stopConfig()
    }
    Connections {
        target: session
        function onConfigSaidChanged() {
            sheet.said = session.configSaid === "" ? ({}) : JSON.parse(session.configSaid)
        }
    }
    SetupDialog {
        id: setupDialog
        // The sheet's own place in the window: a popup inside one that has not opened yet has no overlay, so the setup asked
        // for from the What's new card came up only once Settings was opened.
        parent: sheet.parent
        defs: sheet.listed === null ? [] : sheet.listed.settings
        onInterview: (text) => sheet.interviewWanted(text)
        onProviders: { sheet.tabId = "providers"; sheet.open() }
        onClosed: if (!sheet.opened) session.stopConfig()
    }

    modal: true
    Overlay.modal: Scrim {}
    focus: true
    padding: 0
    // min(1080 px, 96% of the window) by min(780 px, 94%), as the web's sheet; its popover surface, 12 px corners, and
    // a ring of the text colour at a tenth.
    width: Math.min(1080, (parent ? parent.width : 1000) * 0.96)
    height: Math.min(780, (parent ? parent.height : 760) * 0.94)
    x: parent ? Math.round((parent.width - width) / 2) : 0
    y: parent ? Math.round((parent.height - height) / 2) : 0
    background: PopSurface {}

    /** The server's omp-app, for the versions line under the sections. */
    property string serverVersion: ""
    readonly property PortCalls calls: PortCalls {}
    onAboutToShow: calls.call("A0.app", "serverInfo", {}, (answer) => { sheet.serverVersion = answer.serverVersion }, () => {})

    // A popup is no Item, so its content carries the dialog's role and name.
    contentItem: Item {
        objectName: "settings-sheet"
        Accessible.role: Accessible.Dialog
        Accessible.name: "Settings"

        RowLayout {
            anchors.fill: parent
            spacing: 0

            // The sections (`nav`, 224 px): the title, the search, App, then omp's tabs under their label, each with how
            // many settings this scope's file changes; what runs at the foot.
            ColumnLayout {
                // 224 with its 12 px padding (`w-56 p-3`).
                Layout.preferredWidth: 200
                Layout.maximumWidth: 200
                Layout.fillHeight: true
                Layout.margins: 12
                spacing: 8
                Label {
                    leftPadding: 4
                    text: "Settings"
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    font.weight: Font.Medium
                }
                SettingRow.Field {
                    id: search
                    Layout.fillWidth: true
                    implicitHeight: 32
                    leftPadding: 28
                    rightPadding: text === "" ? 8 : 28
                    placeholderText: "Search"
                    Accessible.name: "Search settings"
                    onTextChanged: sheet.query = text
                    // Enter opens the first App section the search found, as the web's field does: from the field a
                    // keyboard reached a result only after tabbing through every section (live test, round 13).
                    onAccepted: {
                        const first = sheet.all.find((line) => line.kind === "appLink")
                        if (first !== undefined) sheet.openSection(first.id)
                    }
                    Keys.onEscapePressed: (event) => {
                        if (text === "") { event.accepted = false; return }
                        text = ""
                    }
                    background: Rectangle {
                        radius: Theme.radius(6)
                        color: "transparent"
                        border.color: search.activeFocus ? Theme.accent : Theme.l2
                        Icon { x: 8; anchors.verticalCenter: parent.verticalCenter; shape: "search"; size: 14; color: Theme.t3 }
                    }
                    // The search field's clear mark while it holds text (a search input's own ×, as the browser draws it).
                    ToolButton {
                        visible: search.text !== ""
                        anchors.right: parent.right
                        anchors.rightMargin: 4
                        anchors.verticalCenter: parent.verticalCenter
                        implicitWidth: 20
                        implicitHeight: 20
                        focusPolicy: Qt.NoFocus
                        Accessible.name: "Clear the search"
                        onClicked: { search.text = ""; search.forceActiveFocus() }
                        contentItem: Item { Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: parent.parent.hovered ? Theme.t1 : Theme.t3 } }
                        background: Item {}
                    }
                }
                ListView {
                    id: tabs
                    SmoothScroll {}
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    model: sheet.listed === null ? [] : [{ id: "app", label: "App" }, { group: "omp" }].concat(sheet.listed.tabs)
                    Accessible.role: Accessible.List
                    Accessible.name: "Settings sections"
                    delegate: ItemDelegate {
                        id: tabRow
                        objectName: !heading && modelData.id === "app" ? "settings-tab-app"
                                   : !heading && modelData.id === "providers" ? "settings-tab-providers" : ""
                        required property var modelData
                        readonly property bool heading: modelData.group !== undefined
                        readonly property int changedCount: heading ? 0 : S.changedIn(sheet.shownDefs, modelData.id, sheet.entries, sheet.fileLayer)
                        readonly property bool current: !heading && sheet.needle === "" && sheet.tabId === modelData.id
                        width: tabs.width
                        height: heading ? 32 : 32
                        enabled: !heading
                        leftPadding: 8
                        rightPadding: 8
                        topPadding: heading ? 12 : 0
                        bottomPadding: heading ? 4 : 0
                        Accessible.name: heading ? modelData.group : modelData.label + (changedCount > 0 ? ", " + changedCount + " changed" : "")
                        Accessible.selected: current
                        onClicked: {
                            search.text = ""
                            sheet.tabId = modelData.id
                        }
                        background: Rectangle {
                            radius: Theme.radius(6)
                            color: tabRow.heading ? "transparent" : tabRow.current ? Theme.l2 : tabRow.hovered ? Theme.l1 : "transparent"
                        }
                        contentItem: RowLayout {
                            spacing: 8
                            Label {
                                Layout.fillWidth: true
                                text: tabRow.heading ? tabRow.modelData.group : tabRow.modelData.label
                                color: tabRow.heading ? Theme.t3 : tabRow.current || tabRow.hovered ? Theme.t1 : Theme.t2
                                font.pixelSize: tabRow.heading ? Theme.small : Theme.body
                                elide: Text.ElideRight
                            }
                            Label {
                                visible: tabRow.changedCount > 0
                                text: tabRow.changedCount + " changed"
                                color: Theme.accentInk
                                font.pixelSize: Theme.small
                            }
                        }
                    }
                }
                // What runs, at a glance for troubleshooting: omp, the server's omp-app, and this desktop app.
                Label {
                    visible: sheet.listed !== null
                    Layout.fillWidth: true
                    leftPadding: 4
                    text: sheet.listed === null ? "" : ["omp " + sheet.listed.omp,
                        sheet.serverVersion !== "" ? "omp-app " + (sheet.serverVersion === "0.0.0" ? "dev" : sheet.serverVersion) : "",
                        session.appVersion === "" ? "" : "desktop " + (session.appVersion === "0.0.0" ? "dev" : session.appVersion)].filter((part) => part !== "").join(" · ")
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    // Wrapped, as the web's line (`whitespace: normal`), so all three versions show.
                    wrapMode: Text.Wrap
                }
            }
            Rectangle { Layout.fillHeight: true; implicitWidth: 1; color: Theme.l2 }

            ColumnLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 0
                // Whose settings a change goes to: omp's own for every folder, or this folder's (the web's header,
                // `px-5 py-2.5 pr-12`, clear of the ×).
                RowLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 20
                    Layout.rightMargin: 48
                    Layout.topMargin: 10
                    Layout.bottomMargin: 10
                    Layout.minimumHeight: 28
                    spacing: 8
                    Rectangle {
                        visible: sheet.folder !== ""
                        implicitWidth: scopes.implicitWidth + 4
                        implicitHeight: scopes.implicitHeight + 4
                        radius: Theme.radius(8)
                        color: "transparent"
                        border.color: Theme.l2
                        Accessible.role: Accessible.Grouping
                        Accessible.name: "Whose settings"
                        Row {
                            id: scopes
                            anchors.centerIn: parent
                            spacing: 2
                            Repeater {
                                model: [{ here: false, label: "Every folder" }, { here: true, label: "This folder" }]
                                delegate: SettingRow.Segment {
                                    required property var modelData
                                    text: modelData.label
                                    picked: sheet.thisFolder === modelData.here
                                    onClicked: sheet.thisFolder = modelData.here
                                }
                            }
                        }
                    }
                    Label {
                        visible: sheet.folder !== ""
                        Layout.fillWidth: true
                        text: sheet.thisFolder
                              ? "Saved in " + (sheet.folder.split("/").filter((part) => part !== "").pop() || sheet.folder) + "/.omp, for this folder only"
                              : "Saved in omp's settings file, for every folder"
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        elide: Text.ElideRight
                    }
                    Item { Layout.fillWidth: true; visible: sheet.folder === "" }
                }
                Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

            // A list, so only the rows in view are made: a search over every tab can find hundreds.
            ListView {
                id: page
                SmoothScroll {}
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                // The page's side margins: the list places its rows at its own left, so they come from here.
                leftMargin: 20
                rightMargin: 20
                KeyedRows { id: rows; view: page; keyOf: sheet.lineKey; items: sheet.lines }
                model: rows.model
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: AppScrollBar {}
                Accessible.role: Accessible.List
                Accessible.name: sheet.needle !== "" ? "Search results" : "Settings"
                header: Item {
                    width: page.width - 40
                    height: problemText.visible ? problemText.implicitHeight + 24 : 20
                    WaitProbe {
                        name: "settings: the page"
                        screen: "settings"
                        waiting: sheet.opened && (sheet.config === null || !sheet.config.loaded)
                    }
                    Label {
                        id: problemText
                        visible: sheet.config !== null && sheet.config.problem !== null && sheet.config.problem !== undefined
                        y: 16
                        width: parent.width
                        text: sheet.config !== null && sheet.config.problem ? sheet.config.problem : ""
                        color: Theme.bad
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                }
                footer: Item { width: page.width - 40; height: 32 }
                delegate: Loader {
                            id: line
                            required property string json
                            readonly property var modelData: JSON.parse(json)
                            width: page.width - 40
                            sourceComponent: modelData.kind === "head" ? headLine : modelData.kind === "group" ? groupLine
                                           : modelData.kind === "found" ? foundLine : modelData.kind === "note" ? noteLine
                                           : modelData.kind === "appLink" ? appLinkLine
                                           : modelData.kind === "signIn" ? signInLine
                                           : modelData.kind === "secrets" ? secretsLine
                                           : modelData.kind === "mcp" ? mcpLine
                                           : modelData.kind === "roles" ? rolesLine
                                           : modelData.kind === "searchKeys" ? searchKeysLine
                                           : modelData.kind === "appVersion" ? appVersionLine
                                           : modelData.kind === "look" ? lookLine
                                           : modelData.kind === "voice" ? voiceLine
                                           : modelData.kind === "notifications" ? notificationsLine
                                           : modelData.kind === "server" ? serverLine
                                           : modelData.kind === "keys" ? keysLine
                                           : modelData.kind === "omp" ? ompLine
                                           : modelData.kind === "meaning" ? meaningLine
                                           : modelData.kind === "devices" ? devicesLine
                                           : modelData.kind === "sharing" ? sharingLine
                                           : modelData.kind === "workspaces" ? workspacesLine
                                           : modelData.kind === "debugLog" ? debugLogLine
                                           : modelData.kind === "setup" ? setupLine : rowLine
                            Component {
                                id: signInLine
                                SignInSection {}
                            }
                            Component {
                                id: secretsLine
                                SavedSecrets {}
                            }
                            Component {
                                id: mcpLine
                                // The open chat's folder, else the server's: a folder's own MCP file is listed with yours.
                                McpServers { folder: sheet.folder !== "" ? sheet.folder : session.folder }
                            }
                            // The Model tab's first part: which model each of omp's roles uses is set in omp's model
                            // panel (Alt+M), not in the rows below.
                            // Under sign-in: the web search engines' keys, which the Models dialog has at Web search
                            // (omp has no sign-in for most of them).
                            Component {
                                id: appVersionLine
                                AppVersionSection {}
                            }
                            Component {
                                id: lookLine
                                LookSection {}
                            }
                            Component {
                                id: notificationsLine
                                NotificationsSection {}
                            }
                            Component {
                                id: voiceLine
                                VoiceSettings { session: sheet.appSession }
                            }
                            Component {
                                id: serverLine
                                ServerSection {}
                            }
                            Component {
                                id: setupLine
                                SetupSection {
                                    setupDialog: sheet.setupDialogRef
                                    onSetupRequested: setupDialog.open()
                                    onUndoRequested: {
                                        setupDialog.open()
                                        Qt.callLater(() => setupDialog.undoSaved())
                                    }
                                }
                            }
                            // The keys, as the keys sheet (Ctrl+/) lists them.
                            Component {
                                id: keysLine
                                ColumnLayout {
                                    spacing: 10
                                    Label {
                                        Layout.topMargin: 16
                                        text: "Keys"
                                        color: Theme.t3
                                        font.pixelSize: Theme.small
                                        font.weight: Font.Medium
                                        Accessible.role: Accessible.Heading
                                    }
                                    KeyList { Layout.fillWidth: true }
                                }
                            }
                            Component {
                                id: ompLine
                                OmpSection {}
                            }
                            Component {
                                id: meaningLine
                                MeaningSection {}
                            }
                            Component {
                                id: devicesLine
                                DevicesSection {}
                            }
                            Component {
                                id: sharingLine
                                SharingSection {}
                            }
                            Component {
                                id: workspacesLine
                                WorkspacesSection {}
                            }
                            Component {
                                id: debugLogLine
                                DebugLogSection {}
                            }
                            Component {
                                id: searchKeysLine
                                ColumnLayout {
                                    spacing: 6
                                    Accessible.role: Accessible.Grouping
                                    Accessible.name: "Web search keys"
                                    Label {
                                        Layout.topMargin: 24
                                        text: "Web search keys"
                                        color: Theme.t3
                                        font.pixelSize: Theme.small
                                        font.weight: Font.Medium
                                        Accessible.role: Accessible.Heading
                                    }
                                    RowLayout {
                                        Layout.fillWidth: true
                                        spacing: 12
                                        Label {
                                            Layout.fillWidth: true
                                            text: session.chatId === ""
                                                  ? "Open a chat to set search engine keys: omp keeps them through a chat."
                                                  : "Keys for omp's web search engines (TinyFish, Keenable, Brave, Jina, Firecrawl and the others), a test search for each, and the order omp tries them in."
                                            color: Theme.t2
                                            font.pixelSize: Theme.body
                                            wrapMode: Text.Wrap
                                        }
                                        AppButton {
                                            size: "sm"
                                            variant: "outline"
                                            enabled: session.chatId !== ""
                                            text: "Search engines…"
                                            onClicked: {
                                                sheet.close()
                                                sheet.hubWanted("web")
                                            }
                                        }
                                    }
                                }
                            }
                            Component {
                                id: rolesLine
                                ColumnLayout {
                                    spacing: 8
                                    Accessible.role: Accessible.Grouping
                                    Accessible.name: "Roles and models"
                                    Label {
                                        Layout.topMargin: 24
                                        text: "Roles and models"
                                        color: Theme.t3
                                        font.pixelSize: Theme.small
                                        font.weight: Font.Medium
                                        Accessible.role: Accessible.Heading
                                    }
                                    RowLayout {
                                        Layout.fillWidth: true
                                        spacing: 12
                                        Label {
                                            Layout.fillWidth: true
                                            text: session.chatId === ""
                                                  ? "Open a chat to set omp's roles: its model panel reads them in the chat's folder."
                                                  : "Which model each of omp's roles uses (default, slow, smol, …) and at which thinking level, for this project or everywhere."
                                            color: Theme.t2
                                            font.pixelSize: Theme.body
                                            wrapMode: Text.Wrap
                                        }
                                        AppButton {
                                            size: "sm"
                                            variant: "outline"
                                            enabled: session.chatId !== ""
                                            text: "Roles and models…"
                                            onClicked: {
                                                sheet.close()
                                                sheet.hubWanted(session.role === "" ? "default" : session.role)
                                            }
                                        }
                                    }
                                }
                            }
                            Component {
                                id: headLine
                                ColumnLayout {
                                    spacing: 4
                                    Label {
                                        // The App tab, the app's own, has no number (the web's breadcrumb).
                                        text: line.modelData.index < 0 ? line.modelData.tab.label
                                              : String(line.modelData.index + 1).padStart(2, "0") + " · " + line.modelData.tab.label
                                        color: Theme.t3
                                        font.pixelSize: Theme.small
                                    }
                                    Label {
                                        text: line.modelData.tab.label
                                        Layout.preferredHeight: Theme.px(28)
                                        verticalAlignment: Text.AlignVCenter
                                        color: Theme.t1
                                        font.pixelSize: Theme.px(18)
                                        font.weight: Font.Medium
                                        Accessible.role: Accessible.Heading
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        text: line.modelData.tab.lead
                                        color: Theme.t2
                                        font.pixelSize: Theme.body
                                        wrapMode: Text.Wrap
                                    }
                                }
                            }
                            Component {
                                id: groupLine
                                Label {
                                    topPadding: 24
                                    bottomPadding: 4
                                    text: line.modelData.text
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                    font.weight: Font.Medium
                                    Accessible.role: Accessible.Heading
                                }
                            }
                            Component {
                                id: foundLine
                                Label {
                                    topPadding: 18
                                    text: line.modelData.text
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                    font.weight: Font.Medium
                                    Accessible.role: Accessible.Heading
                                }
                            }
                            // A section of the App page the search found: opens the page there.
                            Component {
                                id: appLinkLine
                                ItemDelegate {
                                    id: appLink
                                    implicitHeight: 44
                                    Accessible.name: line.modelData.text + ": open"
                                    onClicked: sheet.openSection(line.modelData.id)
                                    background: Rectangle {
                                        color: appLink.hovered ? Theme.l1 : "transparent"
                                        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.l1 }
                                    }
                                    contentItem: RowLayout {
                                        spacing: 8
                                        Label { Layout.fillWidth: true; text: line.modelData.text; color: Theme.t1; font.pixelSize: Theme.body }
                                        Label { text: "Open"; color: Theme.t3; font.pixelSize: Theme.small }
                                        Icon { shape: "chevron-right"; size: 14; color: Theme.t3 }
                                    }
                                }
                            }
                            Component {
                                id: noteLine
                                Label {
                                    topPadding: 20
                                    text: line.modelData.text
                                    color: Theme.t3
                                    font.pixelSize: Theme.body
                                }
                            }
                            Component {
                                id: rowLine
                                SettingRow {
                                    def: line.modelData.def
                                    entries: sheet.entries
                                    fileLayer: sheet.fileLayer
                                    problem: sheet.said.failed === true && sheet.said.key === line.modelData.def.key ? sheet.said.text : ""
                                    onWrite: (key, value) => sheet.write(key, value)
                                }
                            }
                        }
            }
            }
        }
        // The sheet's × (`top-2 right-2`, a 28 px ghost button).
        SettingRow.Plain {
            anchors.top: parent.top
            anchors.right: parent.right
            anchors.margins: 8
            implicitWidth: 28
            implicitHeight: 28
            shape: "x"
            Accessible.name: "Close"
            onClicked: sheet.close()
        }
    }
}
