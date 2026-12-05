import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "settings.mjs" as S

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
    property bool thisFolder: false
    property string tabId: ""
    property string query: ""
    // omp's settings list, read once.
    property var listed: null
    // The page's lines: a tab's head, its sections and rows, or a search's results. Rebuilt only when what shows
    // changes, so a value written does not rebuild the rows (or move the page).
    property var lines: []
    // What the last write came to: its row shows a failure.
    property var said: ({})

    readonly property string fileLayer: thisFolder ? "project" : "global"
    readonly property var config: session.config === "" ? null : JSON.parse(session.config)
    readonly property var entries: config !== null && config.entries ? config.entries : ({})
    function openSetup() { setupDialog.open() }
    readonly property var shownDefs: listed === null ? [] : S.visible(listed.settings, entries)
    readonly property string shownKeys: shownDefs.map((def) => def.key).join(",")
    readonly property string needle: query.trim().toLowerCase()

    function layout() {
        if (listed === null) { lines = []; return }
        const out = []
        if (needle !== "") {
            const found = shownDefs.filter((def) => S.matches(def, needle))
            if (found.length === 0) out.push({ kind: "note", text: "No settings match “" + needle + "”." })
            for (const tab of listed.tabs) {
                const rows = found.filter((def) => def.tab === tab.id)
                if (rows.length === 0) continue
                out.push({ kind: "found", text: tab.label })
                for (const def of rows) out.push({ kind: "row", def: def })
            }
        } else if (tabId === "app") {
            // The app's own settings, before omp's tabs (the web's `AppPage.tsx`).
            out.push({ kind: "head", index: -1, tab: { label: "App", lead: "Its version, how it looks, the server it is connected to, the omp it runs, the devices paired with it, its debug log, and its keys." } },
                     { kind: "appVersion" }, { kind: "look" }, { kind: "workspaces" }, { kind: "voice" }, { kind: "notifications" }, { kind: "server" }, { kind: "omp" },
                     { kind: "setup" }, { kind: "meaning" }, { kind: "devices" }, { kind: "sharing" }, { kind: "debugLog" }, { kind: "keys" })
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
        lines = out
        page.positionViewAtBeginning()
    }
    function write(key, value) {
        said = ({})
        session.writeConfig(key, value)
    }
    function follow() {
        session.followConfig(thisFolder ? folder : "")
    }
    onTabIdChanged: layout()
    onNeedleChanged: layout()
    onShownKeysChanged: layout()
    onThisFolderChanged: follow()
    onFolderChanged: if (folder === "") thisFolder = false
    onOpened: {
        if (listed === null) listed = JSON.parse(session.ompSettings())
        if (tabId === "") tabId = "app"
        query = ""
        search.text = ""
        follow()
        layout()
        search.forceActiveFocus()
    }
    onClosed: session.stopConfig()
    Connections {
        target: session
        function onConfigSaidChanged() {
            sheet.said = session.configSaid === "" ? ({}) : JSON.parse(session.configSaid)
        }
    }
    SetupDialog {
        id: setupDialog
        parent: Overlay.overlay
    }

    modal: true
    focus: true
    padding: 0
    width: Math.min(960, (parent ? parent.width : 1000) - 48)
    height: Math.min(720, (parent ? parent.height : 760) - 48)
    x: parent ? (parent.width - width) / 2 : 0
    y: parent ? (parent.height - height) / 2 : 0
    background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }

    // A popup is no Item, so its content carries the dialog's role and name.
    contentItem: ColumnLayout {
        spacing: 0
        objectName: "settings-sheet"
        Accessible.role: Accessible.Dialog
        Accessible.name: "Settings"

        RowLayout {
            Layout.fillWidth: true
            Layout.margins: 12
            spacing: 10
            Label {
                text: "Settings"
                color: Theme.t1
                font.pixelSize: Theme.title
                font.weight: Font.Medium
            }
            SettingRow.Field {
                id: search
                Layout.fillWidth: true
                Layout.maximumWidth: 360
                placeholderText: "Search"
                Accessible.name: "Search settings"
                onTextChanged: sheet.query = text
                Keys.onEscapePressed: (event) => {
                    if (text === "") { event.accepted = false; return }
                    text = ""
                }
            }
            Item { Layout.fillWidth: true }
            // Where the changes go: every folder's settings file, or this folder's own (the web's toggle).
            Rectangle {
                // The App tab's settings are the app's and the server's, not a folder's.
                visible: sheet.folder !== "" && (sheet.tabId !== "app" || sheet.needle !== "")
                implicitWidth: scopes.implicitWidth + 4
                implicitHeight: scopes.implicitHeight + 4
                radius: Theme.radius(8)
                color: "transparent"
                border.color: Theme.l2
                Accessible.role: Accessible.Grouping
                Accessible.name: "Where changes are saved"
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
            SettingRow.Plain {
                shape: "x"
                Accessible.name: "Close"
                onClicked: sheet.close()
            }
        }
        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }

        RowLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            spacing: 0

            // The tabs, each with how many settings this scope's file changes in it.
            ListView {
                id: tabs
                Layout.preferredWidth: 200
                Layout.fillHeight: true
                Layout.topMargin: 8
                clip: true
                model: sheet.listed === null ? [] : [{ id: "app", label: "App" }].concat(sheet.listed.tabs)
                Accessible.role: Accessible.List
                Accessible.name: "Settings sections"
                delegate: ItemDelegate {
                    id: tabRow
                    required property var modelData
                    readonly property int changedCount: S.changedIn(sheet.shownDefs, modelData.id, sheet.entries, sheet.fileLayer)
                    readonly property bool current: sheet.needle === "" && sheet.tabId === modelData.id
                    width: tabs.width - 8
                    x: 8
                    height: 30
                    Accessible.name: modelData.label + (changedCount > 0 ? ", " + changedCount + " changed" : "")
                    Accessible.selected: current
                    onClicked: {
                        search.text = ""
                        sheet.tabId = modelData.id
                    }
                    background: Rectangle {
                        radius: Theme.radius(6)
                        color: tabRow.current ? Theme.l2 : tabRow.hovered ? Theme.l1 : "transparent"
                    }
                    contentItem: RowLayout {
                        spacing: 6
                        Label {
                            Layout.fillWidth: true
                            text: tabRow.modelData.label
                            color: tabRow.current ? Theme.t1 : Theme.t2
                            font.pixelSize: Theme.body
                            elide: Text.ElideRight
                        }
                        Label {
                            visible: tabRow.changedCount > 0
                            text: tabRow.changedCount
                            color: Theme.accentInk
                            font.pixelSize: Theme.small
                        }
                    }
                }
            }
            Rectangle { Layout.fillHeight: true; width: 1; color: Theme.l2 }

            // A list, so only the rows in view are made: a search over every tab can find hundreds.
            ListView {
                id: page
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                // The page's side margins: the list places its rows at its own left, so they come from here.
                leftMargin: 24
                rightMargin: 24
                model: sheet.lines
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: ScrollBar {}
                Accessible.role: Accessible.List
                Accessible.name: sheet.needle !== "" ? "Search results" : "Settings"
                header: Item {
                    width: page.width - 48
                    height: problemText.visible ? problemText.implicitHeight + 24 : 16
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
                footer: Item { width: page.width - 48; height: 16 }
                delegate: Loader {
                            id: line
                            required property var modelData
                            width: page.width - 48
                            sourceComponent: modelData.kind === "head" ? headLine : modelData.kind === "group" ? groupLine
                                           : modelData.kind === "found" ? foundLine : modelData.kind === "note" ? noteLine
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
                                        Layout.topMargin: 16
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
                                        SettingRow.Plain {
                                            outlined: true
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
                                    spacing: 6
                                    Accessible.role: Accessible.Grouping
                                    Accessible.name: "Roles and models"
                                    Label {
                                        Layout.topMargin: 16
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
                                        SettingRow.Plain {
                                            outlined: true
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
                                    spacing: 2
                                    Label {
                                        // The App tab, the app's own, has no number (the web's breadcrumb).
                                        text: line.modelData.index < 0 ? line.modelData.tab.label
                                              : String(line.modelData.index + 1).padStart(2, "0") + " · " + line.modelData.tab.label
                                        color: Theme.t3
                                        font.pixelSize: Theme.small
                                    }
                                    Label {
                                        text: line.modelData.tab.label
                                        color: Theme.t1
                                        font.pixelSize: Theme.px(18)
                                        font.weight: Font.Medium
                                        Accessible.role: Accessible.Heading
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        Layout.bottomMargin: 8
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
                                    topPadding: 18
                                    bottomPadding: 2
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
}
