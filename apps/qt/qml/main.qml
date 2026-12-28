import QtQuick
import QtQuick as Quick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Shapes
import app.omp.desktop
import "meaning.mjs" as Meaning
import "look.mjs" as Look
import "tours.mjs" as Tours
import "chatlist.mjs" as ChatList
import "helperlist.mjs" as Helpers
import "keys.mjs" as KeyTable
import "triggers.mjs" as Triggers
import "zoom.mjs" as Zoom
import "dashboard.mjs" as Dash
import "filetree.mjs" as Files

// Lantern Bay's desktop window: pairing while this computer has no server, else the chat list (the web app's sidebar:
// `sidebar/Sidebar.tsx`, its sizes and colours) beside the chat. Colours are the web app's theme tokens (`Theme`).
ApplicationWindow {
    id: root
    width: 1200
    height: 800
    minimumWidth: 640
    minimumHeight: 420
    visible: true
    title: "Lantern Bay"
    color: Theme.page
    // The web's faces and body size for every control in the window and its popups (`Theme.sans`, `index.css`).
    font.family: Theme.sans
    font.pixelSize: Theme.body
    // What Qt draws of its own (links, a selection, a scroll view's bars, a spinner, a tooltip) in the theme: it drew them
    // light. Set together: each colour set on its own went through every item of the window again, fourteen times a theme.
    readonly property var ownColours: ({
        link: Theme.accentInk, highlight: Theme.accentFill, highlightedText: "#ffffff",
        window: Theme.pop, windowText: Theme.t1, base: Theme.card, alternateBase: Theme.card, text: Theme.t1,
        button: Theme.l1, buttonText: Theme.t1, light: Theme.l1, midlight: Theme.l2, mid: Theme.l3, dark: Theme.t3,
        placeholderText: Theme.t3
    })
    // (Qt's own type: `Palette.qml` here is the commands' list.)
    Component { id: ownPalette; Quick.Palette {} }
    property var painted: null
    function paint() {
        if (painted === ownColours) return
        const made = ownPalette.createObject(root, ownColours)
        // None for a window on its way out.
        if (made === null) return
        painted = ownColours
        palette = made
    }
    onOwnColoursChanged: Qt.callLater(paint)

    SharedTip {}

    // The theme of the look every device shares, live, following the system's scheme while the look says "system".
    // Only once this window's session has read the look: a new window's empty look would show Tern Dark meanwhile.
    Binding {
        target: Theme
        property: "themeId"
        when: session.look !== ""
        value: Look.themeOf(Look.readLook(session.look), Qt.styleHints.colorScheme === Qt.ColorScheme.Light,
                            ThemeData.themes)
    }
    Binding {
        target: Theme
        property: "styleWanted"
        when: session.look !== ""
        value: Look.styleOf(Look.readLook(session.look), Theme.styles)
    }

    /** Made beside the first window (`Windows.make`): it begins with a new chat, and its places go with it. */
    property bool another: false
    Session {
        id: session
        another: root.another
        // After the theme and the style have taken it.
        onLookChanged: Qt.callLater(() => { Theme.lookShown = true })
        // Links in Markdown text in the theme's accent, as the web's (set before the first text is drawn).
        Component.onCompleted: {
            if (Theme.systemSans === "") Theme.systemSans = Qt.application.font.family
            setLinkColour(String(Theme.accent))
            start()
        }
        // Another launch of the app, or an `omp-app://` link: the window comes forward, and the chat the link names
        // opens once the server it names is the one connected (a link never brings a new server). A launch with
        // --new-window gets a window of its own.
        onActivateRequested: (link) => {
            if (link === "new-window") return Windows.make()
            root.show()
            root.raise()
            root.requestActivate()
            if (link === "") return
            try {
                root.pendingLink = JSON.parse(link)
            } catch (error) {
                root.pendingLink = null
            }
            root.openPendingLink()
        }
        onStateChanged: root.openPendingLink()
        onChatsChanged: root.openPendingLink()
        onListSaid: (text, problem) => {
            root.listSaid = { text: text, problem: problem }
            if (!problem) listSaidFor.restart()
        }
        onServerChanged: session.restorePlace()
        // A file saved for the system's app: the system opens it.
        onOpenExternally: (url) => Qt.openUrlExternally(url)
    }
    // A theme or look change: links drawn from here on take its accent.
    readonly property color linkColour: Theme.accent
    onLinkColourChanged: session.setLinkColour(String(linkColour))
    // The front chat's files stay in its own folder when the sidebar shows another one.
    readonly property string chatFolder: root.appSession.chatFolder || session.folder
    /** What a list action did: a problem stays until the next action; a notice for a moment (the web's 4 s). */
    property var listSaid: null
    Timer { id: listSaidFor; interval: 4000; onTriggered: root.listSaid = null }
    /** The agents there are, as the server lists them; null on a server without them, and until one has said. */
    readonly property var agents: session.agents === "" ? null : JSON.parse(session.agents)?.agents ?? null
    /** Those of the chat list: one whose deletion is on its way is out of it. */
    readonly property var agentsListed: agentState.going.length === 0 ? agents
        : agents?.filter((agent) => agentState.going.every((one) => one.id !== agent.id)) ?? null
    // The chat list's sections (`omp_core::chat_list`) and the ones folded on this computer.
    readonly property var listedSections: {
        try {
            return JSON.parse(session.chatList || "[]")
        } catch (error) {
            return []
        }
    }
    // The open chat where it stands in the list only because it is open: the list is made anew for no other.
    readonly property string stays: ChatList.restsElsewhere(listedSections, session.chatId) ? session.chatId : ""
    readonly property var chatSections: ChatList.standing(listedSections, root.agentsListed ?? [], stays)
    /** The chats that had helpers in the last day, by id, each with how many work; `helperlist.mjs`. */
    readonly property var helperCounts: Helpers.countsOf(session.helpers === "" ? [] : JSON.parse(session.helpers))
    readonly property var unfoldedHelpers: session.unfoldedHelpers === "" ? [] : JSON.parse(session.unfoldedHelpers)
    /** Whether a chat's row is the one in use: the chat shows, or one of its helpers that are folded away under it. */
    function rowInUse(item) {
        return item.id === session.chatId && (!overChat || (onHelper && item.unfolded !== true))
    }
    readonly property var foldedSections: {
        try {
            return JSON.parse(session.foldedSections || "[]")
        } catch (error) {
            return []
        }
    }
    property var pendingLink: null
    // A linked chat opens once the server it names is connected and its chats are read: the list gives the chat's file,
    // which the server opens it from (by its id alone, a chat the server does not hold open is not found).
    function openPendingLink() {
        const link = pendingLink
        if (link === null || session.state !== "connected" || session.chats === "") return
        pendingLink = null
        if (link.server !== session.server || !link.chat) return
        const row = root.chats.find((chat) => chat.id === link.chat)
        root.openChat(link.chat, row && row.sessionFile ? row.sessionFile : "")
    }

    readonly property bool paired: session.state !== "unpaired" && session.state !== "pairing"
                                   && session.state !== "starting" && session.state !== ""
    // A search of the chats, in the sidebar or the palette, looks past the list's first page too (`searchOlderChats`):
    // read once as one starts, let go when neither has words.
    readonly property bool lookingForChats: search.text.trim() !== "" || (commandPalette.opened && commandPalette.query.trim() !== "")
    onLookingForChatsChanged: session.searchOlderChats(lookingForChats)
    readonly property var chats: {
        try {
            return JSON.parse(session.chats || "[]")
        } catch (error) {
            return []
        }
    }
    /**
     * Every chat's name the list has given in this window, older chats a search found included: such a chat keeps its
     * name over the window once the search is let go (it said "New chat", phone live test, round 8).
     */
    property var chatNames: ({})
    function noteChatNames(rows) {
        let next = null
        for (const chat of rows) {
            if (!chat.id || root.chatNames[chat.id] === chat.title) continue
            if (next === null) next = Object.assign({}, root.chatNames)
            next[chat.id] = chat.title
        }
        if (next !== null) root.chatNames = next
    }
    Component.onDestruction: Boxes.windowGone(session)
    onChatsChanged: noteChatNames(root.chats)
    // The older chats a search read are rows of the Chats section only (`older`), not of `chats`.
    function olderChats() {
        return root.chatSections.reduce((older, section) => older.concat(section.rows.filter((row) => row.older)), [])
    }
    onChatSectionsChanged: noteChatNames(olderChats())
    // What the side panels show of the open chat (todos, goal, subagents), or null.
    readonly property var chatDetails: {
        try {
            return root.appSession.chatDetails === "" ? null : JSON.parse(root.appSession.chatDetails)
        } catch (error) {
            return null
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
    /** What the window's middle shows (`omp_core::place`): a chat, a new chat or the dashboard. */
    readonly property var place: session.place === "" ? ({ kind: "new", id: "", back: false, forward: false, panel: "" }) : JSON.parse(session.place)
    readonly property bool onDashboard: place.kind === "dashboard"
    readonly property bool onAgent: place.kind === "agent"
    /** One of the open chat's helpers shows in its place. */
    readonly property bool onHelper: place.kind === "helper"
    /** The dashboard or an agent's page lies over the window's chat, which nothing beside them is about. */
    readonly property bool offChat: onDashboard || onAgent
    /** They or one of its helpers lie over the chat. */
    readonly property bool overChat: offChat || onHelper
    // A file a link opened lies over what is shown, until it is closed; elsewhere it does not show, and back there it is
    // there again. While Files shows, a file of the folder it shows opens in its preview instead, under the tree; one that a
    // message was sent with is in the chat's own folder.
    readonly property string here: onDashboard ? "dashboard" : onAgent ? "agent:" + place.id
        : onHelper ? "helper:" + place.chat + ":" + place.id : session.chatId === "" ? "new" : session.chatId
    property string fileIn: ""
    /** The id of the chat before `chatId`'s last change; "" for a new one that had none yet. */
    property string chatWas: ""
    readonly property var viewed: Files.viewedFile(session.viewedFile)
    /** It was opened from the round of questions, in whose window it shows. */
    readonly property bool fileInRound: fileIn === "round"
    readonly property bool fileInPanel: !fileInRound && panel === "files" && (viewed === null || viewed.folder === chatFolder)
    readonly property bool fileShown: fileIn !== "" && fileIn === here && !fileInPanel
    Connections {
        target: session
        // A new chat gets its id, and another once its omp has started: the file over it is over the same chat still.
        function onChatIdChanged() {
            const id = session.chatId
            if (session.fresh && id !== "" && root.fileIn === (root.chatWas || "new")) root.fileIn = id
            root.chatWas = id
        }
        function onViewedFileChanged() {
            const file = Files.viewedFile(session.viewedFile)
            if (file === null) root.fileIn = ""
            else if (file.state === "reading")
                root.fileIn = round.opened ? "round" : root.panel === "files" && file.folder === root.chatFolder ? "" : root.here
        }
    }
    onFileInRoundChanged: if (fileInRound) fileViewer.forceActiveFocus()
    onFileShownChanged: {
        session.noteFileOver(fileShown)
        if (chatView.keysTaken(false)) return
        if (fileShown) fileViewer.forceActiveFocus()
        else if (onHelper) helperView.item?.forceActiveFocus()
        else if (!overChat) chatView.focusBox()
    }
    Shortcut { sequence: "Escape"; enabled: root.fileShown; onActivated: fileViewer.close() }
    function newChat() {
        session.newChat()
        chatView.focusBox()
    }
    /** A chat from the list, the palette, a search, the bell, a thread, the dashboard or a link. */
    function openChat(id, file) {
        round.close()
        session.openChat(id, file)
        chatView.focusBox()
    }
    /** One of a chat's helpers, in the chat's place, with its transcript's `file` where that is known. */
    function openHelper(chat, chatFile, id, file) {
        round.close()
        session.openHelper(chat, chatFile, id, file)
    }
    // Back in its chat, by whichever way, the keys are in the chat's box.
    onOnHelperChanged: if (!onHelper) backInChat.start()
    // A turn later: what else hangs on the place, the chat's showing too, has followed by then.
    Timer { id: backInChat; interval: 0; onTriggered: if (chatView.visible && !chatView.keysTaken(false)) chatView.focusBox() }
    /** One of the open chat's helpers; with "" the first of its list, the one begun last of those that work. */
    function openAgentOfChat(id) {
        const agents = root.chatDetails?.agents ?? []
        const wanted = id === "" ? agents[0]?.id ?? "" : id
        const agent = agents.find((one) => one.id === wanted)
        if (wanted !== "") root.openHelper(session.chatId, session.chatFile(), wanted, agent?.sessionFile ?? "")
    }
    /** The chat with the list of all its helpers beside it. */
    function openAllHelpers(chat, file) {
        root.openChat(chat, file)
        root.panel = "agents"
    }
    /** The helper that shows, or showed last: gone back to, it stands there at once. */
    property var helperShown: null
    /** A thread, in its chat's Workbench, at one of its entries when `entry` names it; `chat` "" for one of the chat in front. */
    function openThread(id, chat, entry) {
        if (chat !== "") root.openChat(chat, "")
        root.panel = "workbench"
        // Once the panel is that chat's.
        Qt.callLater(() => workbench.openEntry(id, entry))
    }
    /** The agent whose page shows, or showed last: gone back to, it stands there at once. */
    property string agentShown: ""
    /** An agent's page, from its row or once it is made. */
    function openAgent(id) { session.openAgent(id) }
    AgentState {
        id: agentState
        session: root.appSession
        agent: root.agentShown
        shown: root.onAgent
        ids: root.agents === null ? null : root.agents.map((agent) => agent.id)
    }
    NewAgent {
        id: newAgent
        agents: agentState
        onMade: (id) => root.openAgent(id)
    }
    /** Whether the server sends one message to all agents and chats. */
    readonly property bool sendsToAll: session.serverCan.includes("host.broadcasts")
    function openToAll() {
        toAll.active = true
        toAll.item.show()
    }
    // Made as it is first opened.
    Loader {
        id: toAll
        active: false
        sourceComponent: MessageToAll {
            session: root.appSession
            nameOf: (id) => root.agents?.find((agent) => agent.id === id)?.name ?? "Agent"
            onThreadWanted: (id, entry) => root.openThread(id, "", entry)
            onChatWanted: (id) => root.openChat(id, "")
        }
    }
    // Back and forward through the places, as a browser's: Alt+← and →, and the mouse's side buttons.
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("back").hotkey); enabled: root.paired; onActivated: { session.goBack(); root.keyUsed("back") } }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("forward").hotkey); enabled: root.paired; onActivated: { session.goForward(); root.keyUsed("forward") } }
    MouseArea {
        anchors.fill: parent
        z: 900
        enabled: root.paired
        acceptedButtons: Qt.BackButton | Qt.ForwardButton
        onPressed: (mouse) => mouse.button === Qt.BackButton ? session.goBack() : session.goForward()
    }

    // "Go there" of a recording that another box has: that box, in its chat.
    Connections {
        target: Recording
        function onWanted(place, from) {
            if (from !== root) return
            const id = place.slice(place.indexOf(":") + 1)
            if (place.startsWith("new:agent:")) root.openAgent(place.slice("new:agent:".length))
            else if (place.startsWith("reply:")) {
                const one = workbench.all.find((each) => each.id === id)
                root.openThread(id, one?.owner ?? workbench.list?.mainChat ?? session.chatId)
            } else if (place.startsWith("compose:")) {
                root.openChat(id, "")
                root.panel = "workbench"
                Qt.callLater(() => workbench.back())
            } else root.openChat(place, "")
        }
    }

    // omp's notifications while the window is in the background, as the web app's desktop window raises them
    // (`desktop/notify.ts`): the open chat starts waiting for you (a question, an approval), or its turn ends with what
    // omp notifies (`Complete` while completion.notify is on, `Stopped with error` while error.notify is).
    readonly property string openTitle: root.chatNames[session.chatId] || ""
    /** The chats whose name was asked of their file once (`nameOpenChat`). */
    property var namesAsked: ({})
    /** A saved chat that the list has not named (older than its first page): its file names it. */
    function nameIfUnknown() {
        const id = session.chatId
        if (id === "" || root.chatNames[id] !== undefined || root.namesAsked[id]) return
        // A chat with nothing in it has no file yet.
        if (session.transcript === "" || session.transcript === "[]") return
        if (session.nameOpenChat()) root.namesAsked[id] = true
    }
    property bool waitedBefore: false
    Connections {
        target: session
        // Where the server kept the app's log, said where the person reads the chat's notes.
        function onAppLogSent(fileName, problem) {
            chatView.say(problem !== "" ? "The app's log was not sent: " + problem
                                        : "Sent the app's log: the server keeps it as " + fileName + ".")
        }
        function onAsksChanged() {
            let waiting = false
            try {
                waiting = JSON.parse(session.asks || "[]").length > 0
            } catch (error) {
                waiting = false
            }
            if (waiting && !root.waitedBefore && !root.active)
                session.notify(root.openTitle === "" ? "A chat" : root.openTitle, "Waiting for you")
            root.waitedBefore = waiting
        }
        function onTurnSettled(body) {
            if (!root.active) session.notify(root.openTitle === "" ? "A chat" : root.openTitle, body)
        }
        function onTranscriptChanged() { root.nameIfUnknown() }
        function onChatNamed(threadId, title) { root.noteChatNames([{ id: threadId, title: title }]) }
        // Another chat waits for you or ended its turn (the inbox's new rows), notified as the web's window does.
        function onChatNotice(summary, body) {
            if (!root.active) session.notify(summary, body)
        }
    }
    PairingPrompt {
        session: root.appSession
    }
    // The keys go where the window shows: the message box once paired, the address field when pairing. A hidden
    // field keeps active focus in Qt Quick, so without this what was typed after pairing went into the hidden code field
    // and its Enter paired again (found by tests/ui/pair-and-list.sh).
    onPairedChanged: if (paired) chatView.focusBox()
    // The window's zoom (Ctrl+= / Ctrl+- / Ctrl+0, the web desktop window's levels), kept for the next start: the whole
    // window, its popups too, is drawn larger or smaller. The content and the popups' overlay are each scaled from their
    // top left and laid out at the window's size divided by the zoom. Not the window's root item (their parent): Qt takes
    // the root's coordinates for the window's, so with the root scaled it looked the pointer's shape up at the wrong place
    // (no text cursor over text at any zoom but 100%, 2026-12-20). The window sizes both on every resize, so the sizes
    // are set again after it (`applyZoom`).
    property real zoom: Zoom.keptZoom(session.keptZoom())
    function zoomTo(level) {
        zoom = level
        session.keepZoom(level)
    }
    // The chat list's width and the side panel's dragged at their edges (`Edge.qml`) and kept
    // for the next start; the layout's own until one is dragged, and again after a double click.
    // The web's 244 px, 224 px in a window narrower than 1360 (`App.tsx`'s grid).
    readonly property real listOwn: width > 1360 ? 244 : 224
    readonly property real panelOwn: 320
    property real listWidth: keptWidth("list", listOwn)
    property real panelWidth: keptWidth("panel", panelOwn)
    function keptWidth(column, own) {
        const px = session.keptWidth(column)
        return px > 0 ? px : own
    }
    /** The least room the chat keeps beside the list and the panel (the web's 360), and the rail's width. */
    readonly property real chatLeast: 360
    readonly property real railWidth: 40
    function applyZoom() {
        const overlay = Overlay.overlay
        if (!overlay) return
        const width = root.width / root.zoom
        const height = root.height / root.zoom
        for (const scaled of [root.contentItem, overlay]) {
            scaled.transformOrigin = Item.TopLeft
            scaled.scale = root.zoom
            scaled.x = 0
            scaled.y = 0
            scaled.width = width
            scaled.height = height
        }
    }
    onZoomChanged: applyZoom()
    onWidthChanged: Qt.callLater(applyZoom)
    onHeightChanged: Qt.callLater(applyZoom)
    Component.onCompleted: {
        paint()
        Boxes.windowMade(session)
        Qt.callLater(applyZoom)
        session.noteWindowActive(root.active)
    }
    // In front, the open chat is seen; behind, what it settles with goes to the inbox.
    onActiveChanged: session.noteWindowActive(root.active)
    /**
     * A key of the table ran its action: a tour step waiting for it goes on (`ToursOverlay`). The tour has no Shortcut
     * of its own: two for one key are ambiguous in Qt and neither runs.
     */
    signal keyUsed(string key)
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("zoomIn").hotkey)
        onActivated: { root.zoomTo(Zoom.stepZoom(root.zoom, 1)); root.keyUsed("zoomIn") }
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("zoomOut").hotkey)
        onActivated: root.zoomTo(Zoom.stepZoom(root.zoom, -1))
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("zoomReset").hotkey)
        onActivated: { root.zoomTo(1); root.keyUsed("zoomReset") }
    }
    // Ctrl+K: the palette (`Palette.qml`), as the web app's.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("palette").hotkey)
        enabled: root.paired
        onActivated: commandPalette.opened ? commandPalette.close() : commandPalette.open()
    }
    // Ctrl+/: the keys sheet (`KeysSheet.qml`), as the web app's.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("shortcuts").hotkey)
        enabled: root.paired
        onActivated: keysSheet.opened ? keysSheet.close() : keysSheet.open()
    }
    KeysSheet {
        id: keysSheet
        parent: Overlay.overlay
    }
    // Ctrl+,: Settings (`SettingsSheet.qml`), as the web app's.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("settings").hotkey)
        enabled: root.paired
        onActivated: settingsSheet.opened ? settingsSheet.close() : settingsSheet.open()
    }
    SettingsSheet {
        id: settingsSheet
        parent: Overlay.overlay
        appSession: session
        folder: root.chatFolder
        onHubWanted: (role) => modelsDialog.show(role)
        onThreadWanted: (id) => root.openThread(id, workbench.all.find((thread) => thread.id === id)?.owner ?? "")
        // The setup's AI round: a new chat whose first message asks omp to interview you and propose settings.
        onInterviewWanted: (text) => { root.newChat(); Qt.callLater(() => root.appSession.send(text, false)) }
    }
    // The keyboard through the chat list: the row `step` rows on from item `from` (-1: before the first) takes the
    // focus, scrolled into view; false when there is none that way.
    function focusChatRow(from, step) {
        const items = chatList.shown
        for (let index = from + step; index >= 0 && index < items.length; index += step) {
            if (items[index].kind === "header" || items[index].kind === "room") continue
            chatList.positionViewAtIndex(index, ListView.Contain)
            const loaded = chatList.itemAtIndex(index)
            if (loaded === null || loaded.item === null) return false
            loaded.item.forceActiveFocus(Qt.TabFocusReason)
            return true
        }
        return false
    }
    // Ctrl+Shift+D: the Dashboard, as the web app's full-page sheet.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("dashboard").hotkey)
        enabled: root.paired
        onActivated: root.openDashboard()
    }
    /** The dashboard (`DashboardView`) while it shows; null otherwise. */
    property var dashboardView: null
    /**
     * The dashboard is made ahead, a little at a time, once the app has rested for some seconds, and stays: made each
     * time it opened, it held the window still for 0.2 s.
     */
    property bool dashboardAhead: false
    Timer {
        interval: 2000
        running: root.paired && session.state === "connected" && !root.dashboardAhead
        onTriggered: {
            root.dashboardAhead = true
            settingsSheet.prepare()
        }
    }
    // Out of sight in another style, it is made anew, as after the start: a quarter of the window's texts are its own.
    Connections {
        target: Theme
        function onRestylesChanged() { if (Theme.restyles && root.dashboardView === null) root.dashboardAhead = false }
    }
    /** Ctrl+Shift+D, the rail's gauge, the palette. */
    function openDashboard(then) {
        if (!onDashboard && dashboard.item !== null) dashboard.item.fresh = true
        session.openDashboard()
        dashboardThen = then ?? null
        Qt.callLater(dashboardIn)
    }
    /** What the press that opened the dashboard wanted of it, for when it is made. */
    property var dashboardThen: null
    function dashboardIn() {
        if (dashboardView === null || dashboardThen === null) return
        const then = dashboardThen
        dashboardThen = null
        then(dashboardView)
    }
    onDashboardViewChanged: Qt.callLater(dashboardIn)
    /** The questions that wait, one at a time: a chat's, or with "" every chat's (`Round.qml`). */
    function askOneByOne(chat, asks) { round.open(chat, asks) }
    Round {
        id: round
        session: root.appSession
        folder: root.chatFolder
        inSight: root.visibility !== Window.Minimized && root.visibility !== Window.Hidden
        onSaid: (text) => chatView.say(text)
        onFileLeft: if (root.fileInRound) fileViewer.closeNow()
    }
    /** A picture as large as the window allows (`PictureViewer`): `{url, label}`, a figure with its `width` and `height`. */
    function showPicture(picture) { pictureViewer.show(picture) }
    PictureViewer { id: pictureViewer; session: root.appSession }
    /** A sign-in's page, live from the app's own browser. */
    readonly property alias signInHere: signInHereDialog
    SignInHere { id: signInHereDialog; session: root.appSession }
    WhatsNewDialog {
        id: whatsNewDialog
        parent: Overlay.overlay
        appSession: session
        tourOverlay: tourOverlay
    }
    ToursOverlay {
        id: tourOverlay
        parent: Overlay.overlay
        hostWindow: root
        onCompleted: (id) => session.keepTourDone(id)
    }
    // The link-loss banner stays out of brief network blips and offers the web app's recovery actions.
    ConnectionBanner {
        id: connectionBanner
        anchors.top: parent.top
        anchors.topMargin: 12
        anchors.horizontalCenter: parent.horizontalCenter
        z: 1000
        connectionState: session.state
        windowActive: root.active
        onReconnectRequested: session.reconnectNow()
        onChangeServerRequested: {
            settingsSheet.tabId = "app"
            settingsSheet.open()
        }
    }
    // Under the banner's place, so that both can show at once.
    WordsNotice {
        anchors.horizontalCenter: parent.horizontalCenter
        y: 12 + (connectionBanner.visible ? connectionBanner.height + 8 : 0)
        z: 999
        width: Math.min(parent.width - 32, 560)
        other: session.otherMark
        onTaken: session.takeMark()
    }
    // Alt+M: the Models dialog (`ModelsDialog.qml`), each role's model, as the web's; it takes the open chat.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("modelHub").hotkey)
        enabled: root.paired && root.appSession.chatId !== ""
        onActivated: modelsDialog.opened ? modelsDialog.close() : modelsDialog.show("")
    }
    ModelsDialog {
        id: modelsDialog
        session: root.appSession
    }
    Palette {
        id: commandPalette
        parent: Overlay.overlay
        folder: root.chatFolder
        rows: root.paletteRows
        onSearched: (query, scope) => {
            if (query.trim() !== "" && (scope === "All" || scope === "Files") && root.appSession.chatId !== "") paletteFiles.restart()
            if (query.trim() !== "" && (scope === "All" || scope === "Chats")) paletteMeaning.restart()
        }
    }
    // What the palette lists for the open chat: omp's commands and the models, read as it opens.
    Connections {
        target: commandPalette
        function onOpened() {
            const chat = root.appSession
            if (chat.chatId === "") return
            if (chat.commands === "") chat.readCommands(false)
            chat.openModelMenu()
        }
    }
    // The folder's files and the chats by meaning for the palette's words, asked once typing pauses (the web's).
    Timer {
        id: paletteFiles
        interval: 120
        onTriggered: root.appSession.searchFiles(commandPalette.query.trim())
    }
    Timer {
        id: paletteMeaning
        interval: Meaning.MEANING_PAUSE_MS
        onTriggered: session.searchByMeaning(commandPalette.query.trim())
    }
    // The palette's rows: what this app has a target for, in the web palette's order and words (`Palette.tsx`).
    readonly property var paletteRows: {
        if (!commandPalette.opened) return []
        const query = commandPalette.query.trim()
        const keycap = (id) => KeyTable.keycap(KeyTable.binding(id).hotkey)
        const parsed = (text) => {
            try {
                return text === "" ? null : JSON.parse(text)
            } catch (error) {
                return null
            }
        }
        const rows = [
            { key: "app:newChat", group: "Commands", label: "New chat", keys: keycap("newChat"), run: () => root.newChat() },
        ]
        // The way back and forward, as the keys.
        if (root.place.back) rows.push({ key: "place:back", group: "Commands", label: KeyTable.binding("back").label, keys: keycap("back"), run: () => session.goBack() })
        if (root.place.forward) rows.push({ key: "place:forward", group: "Commands", label: KeyTable.binding("forward").label, keys: keycap("forward"), run: () => session.goForward() })
        // The theme: the system's, or one of the themes (its mode's theme, and that mode always).
        rows.push({ key: "theme:system", group: "Commands", label: "Theme: match the system", typed: true,
                    run: () => session.changeLook(JSON.stringify(Object.assign({}, Look.readLook(session.look), { themeMode: "system" }))) })
        for (const id of Look.GALLERY) {
            const theme = ThemeData.themes[id]
            if (theme === undefined) continue
            rows.push({ key: "theme:" + id, group: "Commands", label: "Theme: " + theme.name,
                        detail: theme.mode === "dark" ? "Dark" : "Light", typed: true,
                        run: () => {
                            const picked = Look.pickedLook(Look.readLook(session.look), id, theme.mode)
                            session.changeLook(JSON.stringify(Object.assign({}, picked, { themeMode: theme.mode })))
                        } })
        }
        rows.push({ key: "app:shortcuts", group: "Commands", label: KeyTable.binding("shortcuts").label, keys: keycap("shortcuts"),
                    run: () => keysSheet.open() })
        rows.push({ key: "app:whatsNew", group: "Commands", label: "What's new",
                    detail: "Every update and its tours", run: () => whatsNewDialog.open() })
        rows.push({ key: "app:setup", group: "Commands", label: "Set up Lantern Bay",
                    detail: "A few questions, then the settings that fit",
                    run: () => settingsSheet.openSetup() })
        // The chat's modes (`chatModes`): plan mode, its pause, a goal, the models, a secret.
        const chat = session
        const view = chatView
        if (chat.chatId !== "") {
            const plan = view.planStatus
            if (plan !== null && plan !== undefined && plan.available === true)
                rows.push({ key: "chat:plan", group: "Commands", label: plan.enabled ? "Turn plan mode off" : "Turn plan mode on",
                            keys: keycap("planMode"), run: () => chat.setPlanMode(!plan.enabled) })
            const paused = view.paused
            rows.push({ key: "chat:pause", group: "Commands", label: paused ? "Resume this chat" : "Pause this chat",
                        detail: paused ? undefined : "Every agent holds at its next step",
                        run: () => paused ? chat.resumeChat() : chat.pauseChat() })
            const goal = root.chatDetails !== null ? root.chatDetails.goal : null
            if (goal === null || goal === undefined || goal.status === "dropped" || goal.status === "complete")
                rows.push({ key: "chat:goal", group: "Commands", label: "Set a goal for this chat…",
                            run: () => {
                                root.panel = "progress"
                                Qt.callLater(() => progressPanel.openGoal())
                            } })
            rows.push({ key: "chat:models", group: "Commands", label: KeyTable.binding("modelHub").label, keys: keycap("modelHub"),
                        run: () => modelsDialog.show(chat.role === "" ? "default" : chat.role) })
            rows.push({ key: "chat:secret", group: "Commands", label: "Add a secret…",
                        detail: "The AI sees only its placeholder", run: () => view.openSecret() })
        }
        rows.push({ key: "chats:pauseAll", group: "Commands", label: "Pause all chats", detail: "Every running chat holds at its next step",
                    run: () => session.pauseAll(true) })
        rows.push({ key: "chats:resumeAll", group: "Commands", label: "Resume all chats", run: () => session.pauseAll(false) })
        if (root.sendsToAll)
            rows.push({ key: "app:toAll", group: "Commands", label: "Message to all…", detail: "Your agents and chats read it",
                        run: () => root.openToAll() })
        rows.push({ key: "app:settings", group: "Commands", label: KeyTable.binding("settings").label, keys: keycap("settings"),
                    run: () => settingsSheet.open() })
        rows.push({ key: "app:dashboard", group: "Commands", label: KeyTable.binding("dashboard").label,
                    detail: "Every chat's questions, the to-do list, usage and statistics",
                    keys: keycap("dashboard"), run: () => root.openDashboard() })
        rows.push({ key: "app:addTodo", group: "Commands", label: "Add a to-do", detail: "The dashboard's to-do list, ready to type",
                    run: () => root.openDashboard((view) => view.openTodos(true)) })
        rows.push({ key: "app:openTodos", group: "Commands", label: "Open the to-do list",
                    detail: "The list you and your chats' agents keep, on the dashboard", run: () => root.openDashboard((view) => view.openTodos(false)) })
        rows.push({ key: "app:sidePanel", group: "Commands", label: root.panel === "" ? "Show the side panel" : "Hide the side panel",
                    keys: keycap("sidePanel"), run: () => root.panel = root.panel === "" ? root.panelLast : "" })
        if (root.paired)
            rows.push({ key: "app:inbox", group: "Commands", label: "Inbox",
                        detail: "Chats waiting for you, and turns that ended while you were elsewhere", run: () => inboxButton.show() })
        rows.push({ key: "app:debugLog", group: "Commands", label: "Save debug log",
                    detail: "What the app did, as one file to attach to an issue", run: () => root.saveDebugLog() })
        rows.push({ key: "app:newWindow", group: "Commands", label: KeyTable.binding("newWindow").label, keys: keycap("newWindow"),
                    run: () => Windows.make() })
        for (const [name, title] of [["usage", "Usage"], ["agents", "Subagents"], ["progress", "Progress"], ["jobs", "Jobs"],
                                     ["workbench", "Workbench"], ["questions", "Questions"], ["files", "Files"], ["ports", "Ports"],
                                     ["browser", "Browser"], ["access", "Agent access"]])
            rows.push({ key: "panel:" + name, group: "Commands", label: "Side panel: " + title, run: () => root.panel = name })
        // The tours, found by typing (`typed`).
        for (const tour of Tours.TOURS)
            if (tour.supported)
                rows.push({ key: "tour:" + tour.id, group: "Commands", label: "Tour: " + tour.title, detail: tour.minutes + " min", typed: true,
                            run: () => tourOverlay.start(tour) })
        // The window's servers (the web desktop's `windowServers`): Add a server…, this computer's server when another
        // shows, and each other paired server.
        rows.push({ key: "server:add", group: "Commands", label: "Add a server…", run: () => serverLine.openAdd() })
        if (serverLine.servers !== null) {
            if (!serverLine.isLocal(session.server) && (session.localAvailable || serverLine.localKnown !== undefined))
                rows.push({ key: "server:local", group: "Commands", label: "Use this computer's server", run: () => serverLine.openLocal() })
            for (const known of serverLine.remote)
                if (known.origin !== session.server)
                    rows.push({ key: "server:" + known.origin, group: "Commands", label: "Open the server on " + serverLine.labelOf(known.origin),
                                run: () => session.switchServer(known.origin) })
        }
        // omp's commands, found by typing; each goes into the box.
        const commands = parsed(chat.commands) || []
        for (const command of commands)
            rows.push({ key: "omp:" + command.name, group: "Commands", label: "/" + command.name, detail: command.description, typed: true,
                        run: () => view.insertText("/" + command.name + " ") })
        // The folder's files for the words, each a mention in the box.
        const files = parsed(chat.foundFiles)
        if (query !== "" && files !== null)
            for (const file of files.found.slice(0, 20))
                rows.push({ key: "file:" + file.path, group: "Files", label: file.path, run: () => view.insertText(Triggers.mentionText(file.path)) })
        // The chats by title, then the ones whose talk is closest in meaning.
        const titled = new Set()
        // The older chats a search read (`searchOlderChats`, marked `older` in the Chats section) join for the words.
        for (const one of root.chats.concat(query === "" ? [] : root.olderChats())) {
            const title = one.title === "" ? "Untitled chat" : one.title
            if (query !== "" && title.toLowerCase().indexOf(query.toLowerCase()) !== -1) titled.add(one.id)
            rows.push({ key: "chat:" + one.id, group: "Chats", label: title, run: () => root.openChat(one.id, one.sessionFile || "") })
        }
        const meaning = parsed(session.meaning)
        if (meaning !== null && meaning.kind === "found" && meaning.query === query)
            for (const match of meaning.matches.filter((each) => !titled.has(each.threadId)))
                rows.push({ key: "meaning:" + match.threadId, group: "Chats", label: match.title === "" ? "Untitled chat" : match.title,
                            detail: Meaning.snippet(match.passage, query).map((part) => part.text).join(""), found: true,
                            run: () => root.openChat(match.threadId, match.sessionFile) })
        // The models of the chat's model menu, chosen for the chat.
        const listing = parsed(chat.modelMenu)
        if (listing !== null)
            for (const section of listing.sections)
                for (const model of section.models)
                    rows.push({ key: "model:" + model.provider + "/" + model.id, group: "Models", label: model.name,
                                detail: model.provider + "/" + model.id, run: () => chat.chooseModel(model.provider, model.id) })
        return rows
    }
    // The window's keys from the web app's table (`keys.mjs`): New chat, the chat list, the side panel, Workbench.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("newChat").hotkey)
        enabled: root.paired
        onActivated: { root.newChat(); root.keyUsed("newChat") }
    }
    // A window of its own beside this one, as the web app's Ctrl+Shift+N.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("newWindow").hotkey)
        onActivated: Windows.make()
    }
    // The side panel shown ("usage", "agents", "progress", "jobs", "workbench", "questions", "files", "ports", "browser",
    // "access"), or none; kept with the window's place.
    property string panel: ""
    onPlaceChanged: {
        if (panel !== place.panel) panel = place.panel
        if (place.kind === "agent") agentShown = place.id
        if (place.kind === "helper") helperShown = { id: place.id, file: place.file, chat: place.chat }
    }
    // The panel shown last, which Ctrl+Alt+B brings back (Workbench before any was shown).
    property string panelLast: "workbench"
    onPanelChanged: {
        if (panel !== "") panelLast = panel
        // The file goes into the Files panel's preview.
        if (fileInPanel) fileIn = ""
        if (panel !== place.panel) session.keepPanel(panel)
    }
    function togglePanel(name) {
        panel = panel === name ? "" : name
    }
    // Whether the chat list shows beside the chat (Ctrl+B hides and shows it, as the web app's).
    property bool listShown: true
    /**
     * A side panel open in a window too narrow for it beside the list and a chat of `chatLeast` (the web's #8, `App.tsx`
     * `crowded`): the list steps aside while the panel is open, so the chat keeps its room. Showing the list then puts
     * the panel away; stepping aside never changes `listShown`.
     */
    readonly property bool crowded: panel !== "" && width < listWidth + railWidth + panelOwn + chatLeast
    /**
     * A window too narrow for the list and a readable chat (under 320 px of it, as at 480 px wide): the list steps
     * aside by itself, as the web app folds its list under 640 px, until it is asked for (Show the chat list, Ctrl+B);
     * a change of width forgets the ask (round 27: at 480 px the chat was a 200 px strip beside the list).
     */
    readonly property bool squeezed: width < listWidth + railWidth + 320
    property bool listAsked: false
    onSqueezedChanged: listAsked = false
    readonly property bool listVisible: listShown && !crowded && (!squeezed || listAsked)
    function showList() {
        if (crowded) panel = ""
        listShown = true
        if (squeezed) listAsked = true
    }
    function toggleList() {
        if (listVisible) {
            listShown = false
            listAsked = false
        } else showList()
    }
    /** What the side panel is called (the rail's titles). */
    readonly property var panelTitles: ({ usage: "Usage", agents: "Subagents", progress: "Progress", jobs: "Jobs",
        workbench: "Workbench", questions: "Questions", files: "Files", ports: "Ports", browser: "Browser", access: "Agent access" })
    /** Saves what the app did as one file (the palette's Save debug log, as Settings → App's). */
    readonly property PortCalls debugCalls: PortCalls {}
    function saveDebugLog() {
        debugCalls.call("A0.app", "debugReport", {}, (answer) => {
            const saved = JSON.parse(session.saveDownload(answer.fileName, answer.text))
            chatView.say(saved.error !== undefined ? "The debug log could not be saved: " + saved.error
                : "Saved " + saved.path.slice(saved.path.lastIndexOf("/") + 1) + " to your downloads. Attach it to an issue.")
        }, (words) => chatView.say(words !== "" ? words : "The debug log could not be saved. Try again."))
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("chatList").hotkey)
        enabled: root.paired
        onActivated: root.toggleList()
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("sidePanel").hotkey)
        enabled: root.paired
        onActivated: root.panel = root.panel === "" ? root.panelLast : ""
    }
    // Alt+W: Workbench, with the keys on its first thread (else its search), where its own keys work.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("workbench").hotkey)
        enabled: root.paired
        onActivated: {
            root.panel = "workbench"
            Qt.callLater(workbench.focusList)
        }
    }
    // Alt+A: the first of the chat's helpers, one that works before one that ended, and from any of them back to the chat.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("helper").hotkey)
        enabled: root.paired
        onActivated: {
            if (root.onHelper) session.leaveHelper()
            else if (!root.overChat) root.openAgentOfChat("")
        }
    }
    // A click on an agent access request's notification brings this window forward on its panel; the tray's line and
    // menu go through the window that last said what it is.
    Connections {
        target: session
        function onShowPanel(name) {
            root.show()
            root.raise()
            root.requestActivate()
            root.panel = name
        }
        function onAccessTrayChanged() {
            Windows.trayText = session.accessTray
            Windows.actor = root
        }
        // The update is installed and the new app starts in a moment.
        function onQuitRequested() {
            Qt.quit()
        }
    }

    // —— Pairing ——
    Item {
        anchors.fill: parent
        visible: !root.paired

        Rectangle {
            anchors.centerIn: parent
            width: Math.min(400, parent.width - 48)
            height: pairColumn.implicitHeight + 48
            radius: Theme.radius(12)
            color: Theme.card
            border.color: Theme.l2

            ColumnLayout {
                id: pairColumn
                anchors.fill: parent
                anchors.margins: 24
                spacing: 12

                Label {
                    text: session.state === "starting" ? "Lantern Bay" : "Pair with your server"
                    color: Theme.t1
                    font.pixelSize: Theme.px(20)
                    font.weight: Font.Medium
                }
                Label {
                    Layout.fillWidth: true
                    visible: session.state !== "starting"
                    text: "Make a one-time code on the server with omp-app pair, or in Settings → Devices on a paired device. Or ask a paired device to allow this one."
                    color: Theme.t2
                    font.pixelSize: Theme.body
                    wrapMode: Text.WordWrap
                }
                PairField {
                    id: address
                    Layout.fillWidth: true
                    visible: session.state !== "starting"
                    placeholderText: "Server address"
                    Accessible.name: "Server address"
                    onAccepted: code.forceActiveFocus()
                    // The pairing screen starts in its first field, so the address can be typed at once.
                    onVisibleChanged: if (visible) forceActiveFocus()
                }
                PairField {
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
                    color: session.state === "starting" ? Theme.t2 : Theme.bad
                    font.pixelSize: Theme.body
                    wrapMode: Text.WordWrap
                }
                AppButton {
                    Layout.alignment: Qt.AlignRight
                    visible: session.state === "starting" && session.problem !== ""
                    size: "sm"
                    variant: "outline"
                    text: "Ask it again"
                    onClicked: session.reconnectNow()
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
                        radius: Theme.radius(8)
                        color: pairButton.enabled ? (pairButton.down ? Qt.darker(Theme.accentFill, 1.15) : Theme.accentFill)
                                                  : Theme.chip
                    }
                }
                // The web's Ask to pair: a paired device allows this one; it shows the same six digits (round 18).
                Button {
                    id: askButton
                    Layout.fillWidth: true
                    visible: session.state !== "starting" && session.askDigits === ""
                    enabled: !root.paired && session.state !== "pairing" && address.text.trim() !== ""
                    text: "Ask a paired device instead"
                    Accessible.name: "Ask a paired device instead"
                    onClicked: session.askToPair(address.text)
                    contentItem: Label {
                        text: askButton.text
                        color: askButton.enabled ? Theme.t1 : Theme.t3
                        font.pixelSize: Theme.body
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        implicitHeight: 36
                        radius: Theme.radius(8)
                        color: askButton.hovered ? Theme.l1 : "transparent"
                        border.color: Theme.l3
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: session.askDigits !== ""
                    spacing: 8
                    Label {
                        Layout.fillWidth: true
                        text: "On a device that is already paired, allow this one (Settings → App → Devices). It shows these digits:"
                        color: Theme.t2
                        font.pixelSize: Theme.body
                        wrapMode: Text.WordWrap
                    }
                    Label {
                        Layout.alignment: Qt.AlignHCenter
                        text: session.askDigits
                        color: Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(24)
                        font.letterSpacing: 4
                        Accessible.name: "Digits to match: " + session.askDigits
                    }
                    AppButton {
                        Layout.alignment: Qt.AlignHCenter
                        size: "sm"
                        variant: "ghost"
                        text: "Cancel"
                        onClicked: session.cancelAsk()
                    }
                }
                // This computer's own server, with no code: started when none runs, then paired by itself.
                Button {
                    id: localButton
                    Layout.fillWidth: true
                    visible: session.state !== "starting" && session.localAvailable
                    enabled: session.state !== "pairing"
                    text: "Use this computer's server"
                    Accessible.name: "Use this computer's server"
                    onClicked: session.useThisComputer()
                    contentItem: Label {
                        text: localButton.text
                        color: localButton.enabled ? Theme.t1 : Theme.t3
                        font.pixelSize: Theme.body
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                    }
                    background: Rectangle {
                        implicitHeight: 36
                        radius: Theme.radius(8)
                        color: localButton.hovered ? Theme.l1 : "transparent"
                        border.color: Theme.l3
                    }
                }
                // The servers this computer paired with, each one click away (the web's `WindowServerChoice`).
                ServerSection {
                    Layout.fillWidth: true
                    Layout.topMargin: 16
                    choiceOnly: true
                    visible: remote.length > 0 && session.state !== "starting"
                }
            }
        }
    }

    // —— Chat list and chat ——
    RowLayout {
        id: columns
        anchors.fill: parent
        visible: root.paired
        spacing: 0

        Rectangle {
            id: sidebar
            visible: root.listVisible
            Layout.fillHeight: true
            Layout.preferredWidth: root.listWidth
            color: Theme.page
            Edge {
                objectName: "chat-list-edge"
                anchors.right: parent.right
                anchors.rightMargin: -4
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                z: 10
                label: "Resize the chat list"
                current: root.listWidth
                minimum: 180
                maximum: Math.max(180, Math.min(480, columns.width - root.railWidth - root.chatLeast
                                                     - (sidePanel.visible ? sidePanel.width : 0)))
                onResized: (px) => root.listWidth = px
                onSettled: (px) => session.keepWidth("list", px)
                onReset: {
                    root.listWidth = root.listOwn
                    session.keepWidth("list", 0)
                }
            }

            ColumnLayout {
                anchors.fill: parent
                anchors.margins: 8
                spacing: 4

                // The folder, and Hide the chat list at its right (the web's `PanelLeftClose`, ghost, 28 px).
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 2
                    // Its own maximum, not its button's (a layout takes its children's): the × stays at the row's end.
                    FolderMenu { Layout.fillWidth: true; Layout.maximumWidth: Number.POSITIVE_INFINITY }
                    ToolButton {
                        id: hideListButton
                        objectName: "chat-list-hide"
                        Accessible.name: "Hide the chat list"
                        ToolTip.visible: hovered
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: "Hide the chat list  " + KeyTable.keycap(KeyTable.binding("chatList").hotkey)
                        onClicked: root.listShown = false
                        implicitWidth: 28
                        implicitHeight: 28
                        contentItem: Item {
                            Icon { anchors.centerIn: parent; shape: "panel-left-close"; color: hideListButton.hovered ? Theme.t1 : Theme.t3 }
                        }
                        background: Rectangle { radius: Theme.radius(6); color: hideListButton.hovered ? Theme.l1 : "transparent" }
                    }
                }

                // The search: the web app's (h-8, rounded-md, its glass's colour on focus), "Search" in the field.
                Rectangle {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 32
                    radius: Theme.radius(6)
                    color: search.activeFocus ? Theme.l1 : "transparent"
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 8
                        anchors.rightMargin: 8
                        spacing: 8
                        Icon { shape: "search"; size: 14; color: Theme.t3 }
                        TextField {
                            id: search
                            objectName: "search-chats"
                            Layout.fillWidth: true
                            placeholderText: "Search"
                            Accessible.name: "Search chats"
                            color: Theme.t1
                            placeholderTextColor: Theme.t3
                            font.pixelSize: Theme.body
                            background: null
                            padding: 0
                            leftPadding: 0
                            rightPadding: 0
                            Keys.onEscapePressed: text = ""
                            // Tab or Down goes on to the chats (`focusChatRow`): Qt's own Tab order does not reach the
                            // list's rows.
                            Keys.onTabPressed: (event) => { event.accepted = root.focusChatRow(-1, 1) }
                            Keys.onDownPressed: (event) => { event.accepted = root.focusChatRow(-1, 1) }
                            onTextChanged: {
                                if (text.trim() === "") session.searchByMeaning("")
                                else meaningPause.restart()
                            }
                        }
                    }
                }

                // What the last list action did: "Could not delete it: …" in the bad colour, or a notice.
                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    visible: root.listSaid !== null
                    text: root.listSaid !== null ? root.listSaid.text : ""
                    color: root.listSaid !== null && root.listSaid.problem ? Theme.bad : Theme.t2
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                }

                ListView {
                    id: chatList
                    SmoothScroll {}
                    // The tours' "chat-list": the list under the search, as the web's `data-tour="chat-list"`.
                    objectName: "chat-list"
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    // The column's own 4 px over it are the first header's already.
                    Layout.topMargin: -4
                    clip: true
                    spacing: 0
                    boundsBehavior: Flickable.StopAtBounds
                    // Each section's header, then its rows (`chatlist.mjs`, as the web app's `Sidebar.tsx`).
                    readonly property var chats: ChatList.listItems(root.agentsListed, root.chatSections, search.text, root.foldedSections, agentsNow.at,
                                                                    root.helperCounts, root.unfoldedHelpers)
                    /** With the helpers of the unfolded ones under them, as `helpersSeen` has them by chat. */
                    readonly property var shown: Helpers.withHelpers(chats, helpersSeen)
                    property var helpersSeen: ({})
                    // Nobody sees them while the list is put away: nothing is followed or read then.
                    readonly property string unfolded: JSON.stringify(!sidebar.visible ? [] : chats.filter((item) => item.unfolded === true)
                                                                                                   .map((item) => root.helperCounts[item.id]))
                    readonly property string followed: JSON.stringify(JSON.parse(unfolded).map((chat) => chat.threadId))
                    function follow() { if (session.state === "connected") session.followHelpers(followed) }
                    onFollowedChanged: follow()
                    Connections { target: session; function onStateChanged() { chatList.follow() } }
                    KeyedRows { id: unfoldedChats; items: JSON.parse(chatList.unfolded); keyOf: (chat) => chat.threadId }
                    Instantiator {
                        model: unfoldedChats.model
                        delegate: ChatHelpers {
                            required property string json
                            session: root.appSession
                            chat: JSON.parse(json)
                            held: hold.held
                            minute: agentsNow.at
                            onShownChanged: {
                                const seen = Object.assign({}, chatList.helpersSeen)
                                seen[chat.threadId] = JSON.parse(shown)
                                chatList.helpersSeen = seen
                            }
                            Component.onDestruction: {
                                if (!chatList) return
                                const seen = Object.assign({}, chatList.helpersSeen)
                                delete seen[chat.threadId]
                                chatList.helpersSeen = seen
                            }
                        }
                    }
                    ListHold { id: hold }
                    HoverHandler { parent: chatList; acceptedDevices: Theme.pointers; onPointChanged: hold.moved(point.scenePosition) }
                    WaitProbe {
                        name: "chat list: helpers"
                        screen: "chat list"
                        waiting: session.state === "connected" && Object.keys(chatList.helpersSeen).some((chat) => chatList.helpersSeen[chat].coming > 0)
                    }
                    WaitProbe { name: "chat list: agents"; screen: "chat list"; waiting: session.state === "connected" && session.agents === "" }
                    Timer {
                        id: agentsNow
                        property double at: Date.now()
                        interval: 60000
                        repeat: true
                        running: root.agents !== null && root.agents.length > 0 || unfoldedChats.items.length > 0
                        onTriggered: at = Date.now()
                    }
                    KeyedRows {
                        id: chatRows
                        view: chatList
                        atOnce: 6
                        items: chatList.shown
                        keyOf: (item) => item.kind + " " + (item.kind === "header" ? item.label : item.key ?? item.id)
                    }
                    model: chatRows.model
                    ScrollBar.vertical: AppScrollBar {}
                    delegate: Loader {
                        id: entry
                        required property string json
                        required property int index
                        readonly property var modelData: JSON.parse(json)
                        width: ListView.view.width
                        sourceComponent: ({ header: sectionHeader, row: chatRow, helper: helperRow, all: helperRow, room: helperRoom })[modelData.kind] ?? agentRow
                        Component {
                            id: sectionHeader
                            // The web's `Section` head: 12 px above, then a 24 px line with the name (12 px, medium, t3)
                            // and a chevron turned down while open.
                            Item {
                                height: 36
                                Accessible.role: Accessible.Button
                                Accessible.name: entry.modelData.label
                                Item {
                                    anchors.left: parent.left
                                    anchors.right: parent.right
                                    anchors.bottom: parent.bottom
                                    height: 24
                                    HoverHandler { id: headHover }
                                    TapHandler { onTapped: session.foldSection(entry.modelData.label) }
                                    Row {
                                        anchors.left: parent.left
                                        anchors.leftMargin: 8
                                        anchors.verticalCenter: parent.verticalCenter
                                        spacing: 4
                                        Label {
                                            text: entry.modelData.label
                                            color: headHover.hovered ? Theme.t2 : Theme.t3
                                            font.pixelSize: Theme.px(12)
                                            font.weight: Font.Medium
                                        }
                                        Icon {
                                            anchors.verticalCenter: parent.verticalCenter
                                            shape: "chevron-right"
                                            size: 12
                                            rotation: entry.modelData.folded ? 0 : 90
                                            color: headHover.hovered ? Theme.t2 : Theme.t3
                                        }
                                    }
                                    ToolButton {
                                        id: newButton
                                        readonly property bool agents: entry.modelData.label === "Agents"
                                        objectName: agents ? "new-agent" : entry.modelData.label === "Chats" ? "new-chat" : ""
                                        visible: agents || entry.modelData.label === "Chats"
                                        anchors.right: parent.right
                                        anchors.verticalCenter: parent.verticalCenter
                                        implicitWidth: 24
                                        implicitHeight: 24
                                        Accessible.name: agents ? "New agent" : "New chat"
                                        ToolTip.visible: hovered
                                        ToolTip.delay: Theme.tipDelay
                                        ToolTip.text: agents ? "New agent" : "New chat  " + KeyTable.keycap(KeyTable.binding("newChat").hotkey)
                                        onClicked: agents ? newAgent.open() : root.newChat()
                                        contentItem: Item {
                                            Icon { anchors.centerIn: parent; shape: "plus"; size: 14; color: newButton.hovered ? Theme.t1 : Theme.t3 }
                                        }
                                        background: Rectangle { radius: Theme.radius(4); color: newButton.hovered ? Theme.l1 : "transparent" }
                                    }
                                    ToolButton {
                                        id: toAllButton
                                        objectName: "to-all"
                                        visible: newButton.agents && root.sendsToAll
                                        anchors.right: newButton.left
                                        anchors.verticalCenter: parent.verticalCenter
                                        implicitWidth: 24
                                        implicitHeight: 24
                                        Accessible.name: "Message to all"
                                        ToolTip.visible: hovered
                                        ToolTip.delay: Theme.tipDelay
                                        ToolTip.text: "Message to all"
                                        onClicked: root.openToAll()
                                        contentItem: Item {
                                            Icon { anchors.centerIn: parent; shape: "megaphone"; size: 14; color: toAllButton.hovered ? Theme.t1 : Theme.t3 }
                                        }
                                        background: Rectangle { radius: Theme.radius(4); color: toAllButton.hovered ? Theme.l1 : "transparent" }
                                    }
                                }
                            }
                        }
                        Component {
                            id: agentRow
                            AgentListRow {
                                item: entry.modelData
                                selected: job ? root.rowInUse(item) : root.onAgent && item.id === root.place.id
                                onClicked: job ? root.openChat(item.id, "") : root.openAgent(item.id)
                                onFoldHelpers: session.foldHelpers(item.id)
                                onStepFocus: (step) => {
                                    if (!root.focusChatRow(entry.index, step) && step < 0) search.forceActiveFocus()
                                }
                            }
                        }
                        Component {
                            id: helperRow
                            HelperListRow {
                                item: entry.modelData
                                selected: !all && root.onHelper && item.id === root.place.id && item.chat === root.place.chat
                                onClicked: all ? root.openAllHelpers(item.id, item.file)
                                               : root.openHelper(item.chat, root.helperCounts[item.chat]?.sessionFile ?? "", item.id, item.file)
                                onStepFocus: (step) => root.focusChatRow(entry.index, step)
                            }
                        }
                        // Where one of them comes in a moment.
                        Component { id: helperRoom; Item { implicitHeight: 32 } }
                        Component {
                            id: chatRow
                            ChatListRow {
                                item: entry.modelData
                                session: root.appSession
                                selected: root.rowInUse(item)
                                onOpenWanted: (id, file) => root.openChat(id, file)
                                onFoldHelpers: session.foldHelpers(item.id)
                                onAskDelete: (item) => confirm.ask("delete", item)
                                onActing: root.listSaid = null
                                onAskStop: (item) => confirm.ask("stop", item)
                                // Up from the first row goes back to the search.
                                onStepFocus: (step) => {
                                    if (!root.focusChatRow(entry.index, step) && step < 0) search.forceActiveFocus()
                                }
                            }
                        }
                    }
                    // Under the title matches, the chats whose talk is closest in meaning to the words, each with the
                    // passage that matched and its folder; a chat the titles already show is not listed again
                    // (`ByMeaning` of the web app's `Sidebar.tsx`).
                    footer: ColumnLayout {
                        readonly property var found: root.meaning
                        readonly property var shownByTitle: new Set(ChatList.shownIds(chatList.shown))
                        readonly property var matches: found !== null && found.kind === "found" ? found.matches.filter((match) => !shownByTitle.has(match.threadId)) : []
                        width: chatList.width
                        spacing: 2
                        Label {
                            // Only with no chat at all (a folded section's chats are still there).
                            visible: (search.text.trim() !== "" ? !ChatList.hasRows(chatList.shown) : root.chatSections.every((section) => section.rows.length === 0))
                                     && !(root.meaning !== null && root.meaning.kind === "found" && root.meaning.matches.length > 0)
                            WaitProbe { name: "chats: list"; screen: "chats"; waiting: session.chats === "" }
                            Layout.fillWidth: true
                            leftPadding: 8
                            rightPadding: 8
                            topPadding: 4
                            bottomPadding: 2
                            text: search.text.trim() !== "" ? (session.readingOlder ? "Looking through older chats…" : "No chat's title has \"" + search.text.trim() + "\".")
                                                            : session.state === "connected" && session.chats !== "" ? "No chats here yet." : ""
                            wrapMode: Text.Wrap
                            color: Theme.t3
                            font.pixelSize: Theme.px(12)
                        }
                        Label {
                            Layout.fillWidth: true
                            visible: parent.found !== null && parent.found.kind !== "found"
                            topPadding: 16
                            leftPadding: 8
                            text: parent.found === null ? ""
                                : parent.found.kind === "searching" ? "Searching by meaning…"
                                : parent.found.kind === "off" ? "Search by meaning is off. <a href=\"settings\" style=\"color:" + Theme.t2 + "\">Settings</a>"
                                : parent.found.kind === "failed" ? "Search by meaning failed: " + parent.found.message : ""
                            color: Theme.t3
                            font.pixelSize: Theme.px(12)
                            textFormat: parent.found !== null && parent.found.kind === "off" ? Text.StyledText : Text.PlainText
                            linkColor: Theme.t2
                            onLinkActivated: settingsSheet.open()
                            wrapMode: Text.Wrap
                        }
                        Label {
                            visible: parent.matches.length > 0
                            topPadding: 12
                            leftPadding: 8
                            bottomPadding: 2
                            text: "By meaning"
                            color: Theme.t3
                            font.pixelSize: Theme.px(11)
                            font.weight: Font.Medium
                        }
                        Repeater {
                            model: parent.matches
                            Rectangle {
                                id: meaningRow
                                required property var modelData
                                Layout.fillWidth: true
                                implicitHeight: meaningColumn.implicitHeight + 8
                                radius: Theme.radius(6)
                                color: modelData.threadId === session.chatId ? Theme.l2 : meaningHover.hovered ? Theme.l1 : "transparent"
                                Accessible.role: Accessible.Button
                                Accessible.name: modelData.title === "" ? "Untitled chat" : modelData.title
                                HoverHandler { id: meaningHover }
                                TapHandler { onTapped: root.openChat(meaningRow.modelData.threadId, meaningRow.modelData.sessionFile) }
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
                                        font.pixelSize: Theme.px(13)
                                        elide: Text.ElideRight
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        textFormat: Text.StyledText
                                        text: Meaning.styled(Meaning.snippet(meaningRow.modelData.passage, search.text))
                                        color: Theme.t3
                                        font.pixelSize: Theme.px(11)
                                        wrapMode: Text.Wrap
                                        maximumLineCount: 2
                                        elide: Text.ElideRight
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        text: meaningRow.modelData.folder.split("/").filter((part) => part !== "").pop() ?? meaningRow.modelData.folder
                                        color: Theme.t3
                                        font.pixelSize: Theme.px(10)
                                        elide: Text.ElideRight
                                    }
                                }
                            }
                        }
                    }
                }

                // The foot (the web's computer foot): the link's line, then the theme switch with the keys, What's new,
                // the inbox and Settings at its right.
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 4
                    Layout.rightMargin: 4
                    Layout.topMargin: 8
                    spacing: 4
                    // What came since the person last looked (`WhatsNewCard`), above the link's line, as the web's.
                    WhatsNewCard {
                        id: whatsNewCard
                        Layout.fillWidth: true
                        Layout.leftMargin: 4
                        Layout.rightMargin: 4
                        Layout.bottomMargin: 11
                        visible: root.paired && pending.length > 0
                        appSession: root.appSession
                        tourOverlay: tourOverlay
                        onAllUpdates: whatsNewDialog.open()
                        onSetUp: settingsSheet.openSetup()
                        Connections {
                            target: whatsNewDialog
                            function onOpened() { whatsNewCard.refresh() }
                        }
                    }
                    // The window's server and its link (`ServerMenu`): which server, connected or not, and the others.
                    ServerMenu {
                        id: serverLine
                        objectName: "connection"
                        Layout.fillWidth: true
                    }
                    // The switch and the buttons on one line, the buttons at its end; a list too narrow for both puts the
                    // buttons on a line of their own under the switch (the web's `flex-wrap … justify-between`).
                    GridLayout {
                        id: footRow
                        objectName: "theme"
                        Layout.fillWidth: true
                        readonly property bool oneLine: width >= themeSwitch.implicitWidth + footButtons.implicitWidth + 8
                        columns: oneLine ? 3 : 1
                        columnSpacing: 0
                        rowSpacing: 4
                        // The theme in one click (`ThemeSwitch`): match the system, light, dark, in a bordered group.
                        ThemeSwitch { id: themeSwitch }
                        Item { Layout.fillWidth: true; visible: footRow.oneLine }
                        Row {
                        id: footButtons
                        spacing: 2
                        FootButton {
                            shape: "keyboard"
                            label: "Keyboard shortcuts"
                            tip: "Keyboard shortcuts · " + KeyTable.keycap(KeyTable.binding("shortcuts").hotkey)
                            onClicked: keysSheet.open()
                        }
                        FootButton {
                            id: whatsNewButton
                            objectName: "whats-new-button"
                            shape: "sparkles"
                            label: "What's new"
                            tip: "What's new: every update and its tours"
                            onClicked: whatsNewDialog.open()
                        }
                        InboxButton {
                            objectName: "inbox-button"
                            id: inboxButton
                            appSession: root.appSession
                            enabled: root.paired
                        }
                        FootButton {
                            id: settingsButton
                            objectName: "settings"
                            shape: "settings"
                            label: "Settings"
                            tip: "Settings · " + KeyTable.keycap(KeyTable.binding("settings").hotkey)
                            onClicked: settingsSheet.open()
                        }
                        }
                    }
                }
            }
        }

        // What is shown and the side panel, in one frame (the web's `main`): 12 px corners, a line of l2, 1 px between them.
        Rectangle {
            id: frame
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.topMargin: 6
            Layout.bottomMargin: 6
            Layout.rightMargin: 6
            Layout.leftMargin: root.listVisible ? 0 : 6
            radius: Theme.radius(12)
            // Its line is drawn once, over what stands in it (below).
            color: Theme.panel
            border.width: 0
            // While the chat list is hidden: the button that brings it back, and what is shown by its name.
            RowLayout {
                id: listAway
                x: 7
                y: 1
                width: parent.width - 14
                height: 36
                visible: !root.listVisible
                spacing: 6
                ToolButton {
                    id: showListButton
                    objectName: "chat-list-show"
                    Accessible.name: "Show the chat list"
                    ToolTip.visible: hovered
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: "Show the chat list  " + KeyTable.keycap(KeyTable.binding("chatList").hotkey)
                    onClicked: root.showList()
                    Layout.topMargin: 1
                    implicitWidth: 28
                    implicitHeight: 28
                    contentItem: Item {
                        Icon { anchors.centerIn: parent; shape: "panel-left-open"; color: showListButton.hovered ? Theme.t1 : Theme.t3 }
                    }
                    background: Rectangle { radius: Theme.radius(6); color: showListButton.hovered ? Theme.l1 : "transparent" }
                }
                Label {
                    Layout.fillWidth: true
                    text: root.onDashboard ? "Dashboard" : root.onAgent ? agentState.page?.agent.name ?? "Agent"
                        : root.onHelper ? helperView.item?.name ?? "" : root.openTitle !== "" ? root.openTitle : "New chat"
                    textFormat: Text.PlainText
                    color: Theme.t2
                    font.pixelSize: Theme.small
                    elide: Text.ElideRight
                }
            }
            RowLayout {
                // The tours' "middle": what is shown and the side panel, as the web's `<main data-tour="middle">`.
                objectName: "middle"
                anchors.fill: parent
                anchors.margins: 1
                anchors.topMargin: listAway.visible ? 37 : 1
                spacing: 0
                Item {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    ChatView {
                        id: chatView
                        anchors.fill: parent
                        visible: !root.overChat && !root.fileShown
                        session: root.appSession
                        chatFolder: session.chatFolder || session.folder
                        asked: workbench.asks.decide + workbench.asks.tell
                        onQuestionsWanted: root.askOneByOne(session.chatId, "answer")
                        onOpenThread: (id) => {
                            root.panel = "workbench"
                            workbench.openThread(id)
                        }
                        onHubWanted: (role) => modelsDialog.show(role)
                        onSetupWanted: (text) => settingsSheet.reviewSetup(text)
                        onPanelWanted: (name) => root.panel = name
                        onPaletteWanted: commandPalette.opened ? commandPalette.close() : commandPalette.open()
                        onKeyUsed: (key) => root.keyUsed(key)
                    }
                    Loader {
                        id: dashboard
                        function tell() { root.dashboardView = root.onDashboard ? item : null }
                        anchors.fill: parent
                        active: root.onDashboard || root.dashboardAhead
                        // Also when it is opened before all of it is made: the rest at once held the window still for 0.9 s.
                        asynchronous: true
                        onLoaded: tell()
                        Connections {
                            target: root
                            function onOnDashboardChanged() {
                                // Opened sooner than that, it stays from then on.
                                if (root.onDashboard) root.dashboardAhead = true
                                dashboard.tell()
                            }
                        }
                        visible: root.onDashboard && !root.fileShown
                        WaitProbe {
                            name: "dashboard: the page"
                            screen: "dashboard"
                            waiting: dashboard.visible && dashboard.item === null
                        }
                        Label {
                            anchors.centerIn: parent
                            // Its first parts are drawn while the others are still being made: these words stood over them.
                            visible: dashboard.item === null && dashboard.children.length <= 2
                            text: "Opening the dashboard…"
                            color: Theme.t3
                            font.pixelSize: Theme.small
                        }
                        sourceComponent: DashboardView {
                            appSession: session
                            folder: root.chatFolder
                            stops: dashboardButton.questions
                            onQuestionsWanted: root.askOneByOne("", "answer")
                            onWorkbenchWanted: root.panel = "workbench"
                            onSaid: (text) => chatView.say(text)
                            Component.onDestruction: if (root.dashboardView === this) root.dashboardView = null
                        }
                    }
                    // Made with the first agent opened, and kept.
                    Loader {
                        id: agentPage
                        property bool wanted: false
                        Connections { target: root; function onOnAgentChanged() { if (root.onAgent) agentPage.wanted = true } }
                        Component.onCompleted: if (root.onAgent) wanted = true
                        anchors.fill: parent
                        active: wanted
                        visible: root.onAgent && !root.fileShown
                        sourceComponent: AgentPage {
                            agents: agentState
                            session: root.appSession
                            knownIds: workbench.knownIds
                            now: pageNow.at
                            row: (root.agents ?? []).find((agent) => agent.id === agentState.agent) ?? null
                            onThreadWanted: (id, chat) => root.openThread(id, chat)
                            onOpenThread: (id) => root.openThread(id, "")
                            onSaid: (text) => chatView.say(text)
                            onDeleted: (id) => session.agentGone(id)
                            Timer {
                                id: pageNow
                                property double at: Date.now()
                                interval: 60000
                                repeat: true
                                running: root.onAgent
                                triggeredOnStart: true
                                onTriggered: at = Date.now()
                            }
                        }
                    }
                    // Made with the first helper opened, and kept.
                    Loader {
                        id: helperView
                        anchors.fill: parent
                        active: root.helperShown !== null
                        visible: root.onHelper && !root.fileShown
                        sourceComponent: HelperView {
                            session: root.appSession
                            place: root.helperShown
                            title: root.chatNames[place.chat] ?? ""
                            details: session.chatId === place.chat ? root.chatDetails : null
                            shown: helperView.visible
                            onChatWanted: session.leaveHelper()
                            onAllWanted: root.openAllHelpers(place.chat, "")
                            onOpenThread: (id) => root.openThread(id, "")
                        }
                    }
                    Item {
                        id: overPlace
                        anchors.fill: parent
                        visible: root.fileShown
                    }
                }
                Rectangle { visible: root.panel !== ""; Layout.fillHeight: true; implicitWidth: 1; color: Theme.l2 }
                // The side panel, beside what is shown.
                Rectangle {
                    id: sidePanel
                    objectName: "side-panel"
                    Layout.fillHeight: true
                    Layout.preferredWidth: root.panelWidth
                    visible: root.panel !== ""
                    color: Theme.panel
                    // No title over it, as on the web: the rail beside it shows which one it is, and puts it away.
                    Accessible.role: Accessible.Grouping
                    Accessible.name: root.panelTitles[root.panel] || ""
                    Edge {
                        anchors.left: parent.left
                        anchors.leftMargin: -6
                        anchors.top: parent.top
                        anchors.bottom: parent.bottom
                        z: 10
                        growsLeft: true
                        label: "Resize the side panel"
                        current: sidePanel.width
                        minimum: 240
                        maximum: Math.max(240, columns.width - root.railWidth - root.chatLeast - (sidebar.visible ? sidebar.width : 0))
                        onResized: (px) => root.panelWidth = px
                        onSettled: (px) => session.keepWidth("panel", px)
                        onReset: {
                            root.panelWidth = root.panelOwn
                            session.keepWidth("panel", 0)
                        }
                    }
                    StackLayout {
                        anchors.fill: parent
                        currentIndex: root.panel === "access" ? 1 : root.panel === "agents" ? 2 : root.panel === "progress" ? 3
                                    : root.panel === "jobs" ? 4 : root.panel === "usage" ? 5 : root.panel === "questions" ? 6
                                    : root.panel === "ports" ? 7 : root.panel === "files" ? 8 : root.panel === "browser" ? 9 : 0
                        Workbench {
                            id: workbench
                            objectName: "workbench-panel"
                            session: root.appSession
                            chat: root.appSession
                            folder: root.chatFolder
                            onQuestionsWanted: (asks) => root.askOneByOne(here, asks)
                            onSaid: (text) => chatView.say(text)
                        }
                        AccessPanel {
                            objectName: "access-panel"
                            session: root.appSession
                            chats: root.chats
                            current: root.appSession.chatId
                            onOpenChat: (threadId) => {
                                const row = root.chats.find((chat) => chat.id === threadId)
                                root.openChat(threadId, row && row.sessionFile ? row.sessionFile : "")
                            }
                        }
                        AgentsPanel {
                            session: root.appSession
                            details: root.chatDetails
                            shown: root.panel === "agents"
                            onHelperWanted: (id) => root.openAgentOfChat(id)
                        }
                        ProgressPanel {
                            id: progressPanel
                            objectName: "progress-panel"
                            session: root.appSession
                            details: root.chatDetails
                            plan: {
                                try {
                                    return root.appSession.plan === "" ? null : JSON.parse(root.appSession.plan)
                                } catch (error) {
                                    return null
                                }
                            }
                        }
                        JobsPanel {
                            objectName: "jobs-panel"
                            session: root.appSession
                            shown: root.panel === "jobs"
                            onHelperWanted: (id) => root.openAgentOfChat(id)
                        }
                        UsagePanel {
                            session: root.appSession
                            shown: root.panel === "usage"
                        }
                        QuestionsPanel {
                            objectName: "questions"
                            session: root.appSession
                            shown: root.panel === "questions"
                        }
                        PortsPanel {
                            session: root.appSession
                            objectName: "ports-panel"
                            shown: root.panel === "ports"
                        }
                        FilesPanel {
                            id: filesPanel
                            objectName: "files-panel"
                            session: root.appSession
                            folder: root.chatFolder
                            shown: root.panel === "files"
                            onMention: (text) => chatView.insertText(text)
                        }
                        BrowserPanel {
                            session: root.appSession
                        }
                    }
                    // One viewer for the open file (`viewedFile`), so its unsaved edits stay one: in the Files panel's preview
                    // while Files shows, else over what is shown.
                    FileViewer {
                        id: fileViewer
                        parent: root.fileInRound && round.filePlace !== null ? round.filePlace : root.fileInPanel ? filesPanel.preview : overPlace
                        anchors.fill: parent
                        session: root.appSession
                        knownIds: workbench.knownIds
                        onOpenThread: (id) => {
                            if (root.fileInRound) {
                                closeNow()
                                round.openThread(id)
                                return
                            }
                            root.panel = "workbench"
                            workbench.openThread(id)
                        }
                        onSaid: (text) => chatView.say(text)
                    }
                }
            }
            // The frame's corners: the page's colour outside each arc, over what is drawn there, then the line.
            Repeater {
                model: 4
                Shape {
                    required property int index
                    readonly property real r: frame.radius
                    z: 20
                    width: r
                    height: r
                    x: index % 2 === 0 ? 0 : frame.width - r
                    y: index < 2 ? 0 : frame.height - r
                    rotation: [0, 90, 270, 180][index]
                    preferredRendererType: Shape.CurveRenderer
                    ShapePath {
                        strokeWidth: -1
                        fillColor: Theme.page
                        startX: 0; startY: 0
                        PathLine { x: r; y: 0 }
                        PathArc { x: 0; y: r; radiusX: r; radiusY: r; direction: PathArc.Counterclockwise }
                        PathLine { x: 0; y: 0 }
                    }
                }
            }
            Rectangle {
                z: 21
                anchors.fill: parent
                radius: frame.radius
                color: "transparent"
                border.color: Theme.l2
            }
        }

        // The side panel's opener along the window's right edge: one button per panel; a click shows the panel on it, or
        // hides it when it shows that one already. Workbench's counts what waits on you there, amber, and lights up in
        // the accent for news (`PanelRail.tsx`).
        ColumnLayout {
            objectName: "side-panel-rail"
            Layout.fillHeight: true
            Layout.preferredWidth: 40
            Layout.topMargin: 6
            spacing: 4
            Repeater {
                model: [
                    { name: "usage", title: "Usage", icon: "gauge" },
                    { name: "agents", title: "Subagents", icon: "bot" },
                    { name: "progress", title: "Progress", icon: "list-checks" },
                    { name: "jobs", title: "Jobs", icon: "layers" },
                ]
                delegate: RailButton {
                    required property var modelData
                    panelName: modelData.name
                    title: modelData.title
                    iconName: modelData.icon
                    shown: root.panel
                    onToggle: (name) => root.togglePanel(name)
                }
            }
            ToolButton {
                id: workbenchButton
                readonly property string tipSide: "left"
                readonly property int waiting: root.offChat ? 0 : workbench.waitingCount
                readonly property string lit: waiting > 0 ? "waits" : !root.offChat && workbench.newCount > 0 ? "news" : "quiet"
                Layout.alignment: Qt.AlignHCenter
                implicitWidth: 28
                implicitHeight: 28
                Accessible.name: lit === "waits" ? "Workbench, " + waiting + " waiting for you"
                               : lit === "news" ? "Workbench, " + workbench.newCount + " with news" : "Workbench"
                Accessible.checked: root.panel === "workbench"
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: Accessible.name + " · Ctrl+Alt+B shows or hides the panel"
                onClicked: root.togglePanel("workbench")
                contentItem: Item {
                    Icon {
                        anchors.centerIn: parent
                        shape: "hammer"
                        color: root.panel === "workbench" ? Theme.t1
                             : workbenchButton.lit === "waits" ? Theme.warn : workbenchButton.lit === "news" ? Theme.accentInk
                             : workbenchButton.hovered ? Theme.t1 : Theme.t3
                    }
                }
                background: Rectangle { radius: Theme.radius(6); color: root.panel === "workbench" ? Theme.l2 : workbenchButton.hovered ? Theme.l1 : "transparent" }
                RailCount { count: workbenchButton.waiting }
            }
            RailButton {
                panelName: "questions"
                title: "Questions"
                iconName: "message-circle-question-mark"
                shown: root.panel
                onToggle: (name) => root.togglePanel(name)
            }
            RailButton {
                panelName: "files"
                title: "Files"
                iconName: "folder-tree"
                shown: root.panel
                onToggle: (name) => root.togglePanel(name)
            }
            RailButton {
                panelName: "ports"
                title: "Ports"
                iconName: "network"
                shown: root.panel
                onToggle: (name) => root.togglePanel(name)
            }
            RailButton {
                panelName: "browser"
                title: "Browser"
                iconName: "globe"
                shown: root.panel
                onToggle: (name) => root.togglePanel(name)
            }
            // Agent access: a red dot while it is on at this computer.
            ToolButton {
                id: accessButton
                Layout.alignment: Qt.AlignHCenter
                implicitWidth: 28
                implicitHeight: 28
                Accessible.name: session.accessTray !== "" ? "Agent access, on" : "Agent access"
                Accessible.checked: root.panel === "access"
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: (session.accessTray !== "" ? session.accessTray : "Agent access") + " · Ctrl+Alt+B shows or hides the panel"
                onClicked: root.togglePanel("access")
                contentItem: Item {
                    Icon {
                        anchors.centerIn: parent
                        shape: "monitor-cog"
                        color: root.panel === "access" || accessButton.hovered ? Theme.t1 : Theme.t3
                    }
                }
                background: Rectangle { radius: Theme.radius(6); color: root.panel === "access" ? Theme.l2 : accessButton.hovered ? Theme.l1 : "transparent" }
                Rectangle {
                    visible: session.accessTray !== ""
                    anchors.right: parent.right
                    anchors.top: parent.top
                    width: 8
                    height: 8
                    radius: Theme.radius(4)
                    color: Theme.badBase
                }
            }
            // Under a short rule, the Dashboard (Ctrl+Shift+D), which opens as its own page, not on the panel.
            Rectangle {
                Layout.alignment: Qt.AlignHCenter
                Layout.topMargin: 2
                Layout.bottomMargin: 2
                implicitWidth: 20
                implicitHeight: 1
                color: Theme.l2
            }
            // The dashboard, with what waits on it as a count in its corner (the web's `useDashboardWaiting`): omp's
            // questions that stop a chat, Workbench's threads that wait on you and the to-dos due today or before; read
            // again at each change of the questions or the to-do list, and each hour (a new day counts the next day's).
            ToolButton {
                id: dashboardButton
                readonly property string tipSide: "left"
                objectName: "dashboard-button"
                readonly property int questions: round.stops === null ? 0 : Dash.openQuestionsIn(round.stops)
                property int due: 0
                readonly property int waiting: questions + due + session.threadsWaiting
                readonly property PortCalls calls: PortCalls {}
                function readTodos() {
                    calls.call("A0.todos", "list", {}, (board) => dashboardButton.due = Dash.dueIn(board), () => {})
                }
                Connections {
                    target: session
                    function onWaitingChanged() { dashboardButton.readTodos() }
                }
                Timer { interval: 3600000; repeat: true; running: root.paired; onTriggered: dashboardButton.readTodos() }
                Layout.alignment: Qt.AlignHCenter
                implicitWidth: 28
                implicitHeight: 28
                // The count sits in the button's corner, as the web's: against the padded content (16 px) a count of two
                // digits covered the whole gauge.
                padding: 0
                focusPolicy: Qt.TabFocus
                Accessible.name: Dash.dashboardLabel(waiting)
                ToolTip.visible: hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: (waiting > 0 ? "Dashboard: " + waiting + " waiting (questions, to-dos due)"
                    : "Dashboard: questions, the to-do list, usage and statistics") + " · " + KeyTable.keycap(KeyTable.binding("dashboard").hotkey)
                // Pressed again it goes back, as a panel's button puts its panel away.
                onClicked: root.onDashboard && root.place.back ? session.goBack() : root.openDashboard()
                contentItem: Item {
                    Icon {
                        anchors.centerIn: parent
                        shape: "gauge"
                        color: root.onDashboard || dashboardButton.hovered ? Theme.t1 : Theme.t3
                    }
                    RailCount { count: dashboardButton.waiting }
                }
                background: Rectangle { radius: Theme.radius(6); color: root.onDashboard ? Theme.l2 : dashboardButton.hovered ? Theme.l1 : "transparent" }
            }
            Item { Layout.fillHeight: true }
        }
    }

    // A newer omp-app, for the server or this app: at the window's right, above the message box, 22rem wide at most, as the
    // web's (`UpdatePopup.tsx`: `fixed right-4 bottom-28 w-[min(22rem,calc(100vw-2rem))]`), so it covers neither the box's
    // Send nor the chat list's foot (the guided tours card, the server's row).
    UpdatePopup {
        id: updatePopup
        session: root.appSession
        visible: root.paired && shown
        width: Math.min(352, parent.width - 32)
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        anchors.rightMargin: 16
        anchors.bottomMargin: 112
        z: 50
    }

    // Delete and Stop running ask first, in the web's words (`Sidebar.tsx`'s two alert dialogs).
    AppAlert {
        id: confirm
        property string kind: ""
        property var item: null
        function ask(what, row) {
            kind = what
            item = row
            open()
        }
        title: kind === "delete" ? "Delete this chat?" : "Stop this chat?"
        words: item === null ? ""
            : kind === "delete"
              ? "\u201c" + item.title + "\u201d and its files are deleted. This can't be undone."
              : "\u201c" + item.title + "\u201d is in the middle of a turn: it ends now, as the Stop button ends it. The chat stays in its folder's list, and opening it starts it again."
        action: kind === "delete" ? "Delete" : "Stop running"
        // Delete in the bad colour; Stop running is the dialog's plain action (the web's AlertDialogAction).
        danger: kind === "delete"
        onAccepted: {
            if (kind === "delete") session.deleteChat(item.id)
            else session.stopRunning(item.id)
        }
    }

    // The pairing screen's fields in the theme's colours (Qt's own style draws light fields).
    component PairField: TextField {
        color: Theme.t1
        placeholderTextColor: Theme.t3
        selectionColor: Theme.accentFill
        selectedTextColor: "#ffffff"
        font.pixelSize: Theme.body
        leftPadding: 10
        rightPadding: 10
        background: Rectangle {
            implicitHeight: 36
            radius: Theme.radius(8)
            color: Theme.panel
            border.color: parent.activeFocus ? Theme.accent : Theme.l3
        }
    }

    /** A sidebar foot's 28 px ghost icon button (`icon-sm`): its mark in t3, t1 while hovered, its words as a tooltip. */
    component FootButton: ToolButton {
        id: footButton
        property string shape: ""
        property string label: ""
        property string tip: label
        enabled: root.paired
        implicitWidth: 28
        implicitHeight: 28
        Accessible.name: label
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
        contentItem: Item {
            Icon { anchors.centerIn: parent; shape: footButton.shape; color: footButton.hovered ? Theme.t1 : Theme.t3 }
        }
        background: Rectangle { radius: Theme.radius(6); color: footButton.hovered ? Theme.l1 : "transparent" }
    }
}
