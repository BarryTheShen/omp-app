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
import "keys.mjs" as KeyTable
import "panekeep.mjs" as PaneKeep
import "triggers.mjs" as Triggers
import "zoom.mjs" as Zoom
import "dashboard.mjs" as Dash
import "panedrop.mjs" as PaneDrop
import "filetree.mjs" as Files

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

    /** Made beside the first window (`Windows.make`): it keeps no workspaces, and begins with an empty one. */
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
        // A window that shows the deleted chat moves on to a new chat.
        onChatDeleted: (id) => paneArea.chatSessions().filter((each) => each.chatId === id).forEach((each) => each.blankChat())
        // A file saved for the system's app: the system opens it.
        onOpenExternally: (url) => Qt.openUrlExternally(url)
    }
    // A theme or look change: links drawn from here on take its accent.
    readonly property color linkColour: Theme.accent
    onLinkColourChanged: session.setLinkColour(String(linkColour))
    // The front chat's files stay in its own folder when the sidebar shows another one.
    readonly property string chatFolder: root.chatSession.chatFolder || session.folder
    /** What a list action did: a problem stays until the next action; a notice for a moment (the web's 4 s). */
    property var listSaid: null
    Timer { id: listSaidFor; interval: 4000; onTriggered: root.listSaid = null }
    // The chat list's sections (`omp_core::chat_list`) and the ones folded on this computer.
    readonly property var chatSections: {
        try {
            return JSON.parse(session.chatList || "[]")
        } catch (error) {
            return []
        }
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
     * Every chat's name the list has given in this window, older chats a search found included: a window, its header and
     * its workspace keep naming such a chat once the search is let go (they said "New chat", phone live test, round 8).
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
    /** The chats with a name, as the window's headers and workspaces look them up: `chatNames` as rows. */
    readonly property var namedChats: Object.keys(root.chatNames).map((id) => ({ id: id, title: root.chatNames[id] }))
    // What the side panels show of the open chat (todos, goal, subagents), or null.
    readonly property var chatDetails: {
        try {
            return root.chatSession.chatDetails === "" ? null : JSON.parse(root.chatSession.chatDetails)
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
    // The focused pane's session (#14) and its view: the chat list, the palette, the Models dialog and the side panels act
    // on the chat you are in, whichever window it is in.
    readonly property var chatSession: paneArea.focusedSession
    /** The window you are in shows the dashboard: no chat's threads are counted at the side then. */
    readonly property bool onDashboard: paneArea.paneList.some((pane) => pane.id === paneArea.focusedId && pane.dashboard === true)
    readonly property var frontView: paneArea.focusedView
    // A file a link opened shows in the side panel; closed, the panel shown before it comes back. While Files shows, the
    // file opens in its preview instead, under the tree.
    Connections {
        target: root.chatSession
        function onViewedFileChanged() {
            if (root.panel === "files") return
            if (root.chatSession.viewedFile !== "") {
                if (root.panel !== "file") root.panelBeforeFile = root.panel
                root.panel = "file"
            } else if (root.panel === "file") root.panel = root.panelBeforeFile
        }
    }
    // The window gone to has no file open: the panel shown before the other's file is there.
    onChatSessionChanged: {
        if (root.panel === "file" && root.chatSession.viewedFile === "") root.panel = root.panelBeforeFile
        root.keepThreads()
    }
    // The threads of the chat you are in, whichever window it is in: the Workbench shows them from the first window's
    // session. A window beside it read its chat's threads for itself, and each one opened from there was read again.
    function keepThreads() {
        const chat = root.chatSession
        if (chat && chat.chatId !== "") session.keepThreads(chat.chatId, chat.chatState === "open")
    }
    Connections {
        target: root.chatSession
        function onChatIdChanged() { root.keepThreads() }
        function onChatStateChanged() { root.keepThreads() }
    }
    Connections {
        target: session
        function onStateChanged() { if (session.state === "connected") root.keepThreads() }
    }
    /** The window in use shows nothing: no chat, no new one asked for, no file, not the dashboard. It takes the next chat. */
    function blankInUse() {
        const pane = paneArea.paneList.find((each) => each.id === paneArea.focusedId)
        return pane !== undefined && !pane.filePath && !pane.dashboard && !pane.threadId
            && root.chatSession.chatId === "" && !root.chatSession.fresh
    }
    /** New chat: in the window in use when that is blank, else in a workspace of its own, so what you were in stays. */
    function newChat() {
        if (!root.blankInUse()) session.newWorkspace()
        root.chatSession.newChat()
    }
    /** A chat from the list, the palette, a search, the bell, a thread, the dashboard or a link, as the web's `openChat`
     *  (a browser opens a page so): the window that shows it comes to the front; otherwise a blank window in use takes it;
     *  otherwise it opens in a workspace of its own, as a preview the next one takes the place of. `how`: "behind" leaves
     *  the shown workspace in front (Ctrl+click, the middle button), "beside" opens a window at the right (Alt+click). */
    function openChat(id, file, how) {
        if (how === "behind") return session.openInWorkspace(id, file, true)
        if (session.frontShownChat(id)) return
        if (root.blankInUse()) {
            // A window beside the first keeps the chat with its file at once: a chat opened by its id alone can fail to
            // open again (`dropChat`). The first window's session keeps its own.
            if (root.chatSession !== session) session.setPaneChat(paneArea.focusedId, id, file)
            root.chatSession.openChat(id, file)
        } else if (how === "beside") {
            session.splitPane("right")
            session.setPaneChat(paneArea.focusedId, id, file)
        } else session.openInWorkspace(id, file, false)
    }

    // "Go there" of a recording that another box has: that box, in its chat.
    Connections {
        target: Recording
        function onWanted(place, from) {
            if (from !== root) return
            const id = place.slice(place.indexOf(":") + 1)
            const thread = place.startsWith("reply:")
            if (thread || place.startsWith("compose:")) {
                const one = thread ? workbench.all.find((each) => each.id === id) : undefined
                root.openChat(thread ? one?.owner ?? workbench.list?.mainChat ?? root.chatSession.chatId : id, "")
                root.panel = "workbench"
                // Once the panel is that chat's.
                Qt.callLater(() => thread ? workbench.openThread(id) : workbench.back())
            } else root.openChat(place, "")
        }
    }

    // omp's notifications while the window is in the background, as the web app's desktop window raises them
    // (`desktop/notify.ts`): the open chat starts waiting for you (a question, an approval), or its turn ends with what
    // omp notifies (`Complete` while completion.notify is on, `Stopped with error` while error.notify is).
    readonly property string openTitle: root.chatNames[session.chatId] || ""
    /** The chats whose name was asked of their file once (`nameOpenChat`). */
    property var namesAsked: ({})
    /** A saved chat `chatSession` shows that the list has not named (older than its first page): its file names it. */
    function nameIfUnknown(chatSession) {
        const id = chatSession.chatId
        if (id === "" || root.chatNames[id] !== undefined || root.namesAsked[id]) return
        // A chat with nothing in it has no file yet.
        if (chatSession.transcript === "" || chatSession.transcript === "[]") return
        if (chatSession.nameOpenChat()) root.namesAsked[id] = true
    }
    property bool waitedBefore: false
    Connections {
        target: session
        // Where the server kept the app's log, said where the person reads the chat's notes.
        function onAppLogSent(fileName, problem) {
            root.frontView.say(problem !== "" ? "The app's log was not sent: " + problem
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
            if (!root.active) session.notify(root.openTitle === "" ? "omp" : root.openTitle, body)
        }
        function onTranscriptChanged() { root.nameIfUnknown(session) }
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
    // The chat list's width and the side panel's (the file viewer's apart), dragged at their edges (`Edge.qml`) and kept
    // for the next start; the layout's own until one is dragged, and again after a double click.
    // The web's 244 px, 224 px in a window narrower than 1360 (`App.tsx`'s grid).
    readonly property real listOwn: width > 1360 ? 244 : 224
    readonly property real panelOwn: 320
    readonly property real fileOwn: 560
    property real listWidth: keptWidth("list", listOwn)
    property real panelWidth: keptWidth("panel", panelOwn)
    property real fileWidth: keptWidth("file", fileOwn)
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
     * of its own: two for one key are ambiguous in Qt and neither runs (round 18: Ctrl+Shift+O neither split nor moved
     * the tour on).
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
        // The setup's AI round: a new chat whose first message asks omp to interview you and propose settings.
        onInterviewWanted: (text) => { root.newChat(); Qt.callLater(() => root.chatSession.send(text, false)) }
    }
    // Panes (#14), with the web's Windows keys: split right or down, close, go by direction (left, right, up, down as
    // the binding lists them), cycle, resize the focused pane, share the space equally, swap with the next.
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("splitRight").hotkey); enabled: root.paired; onActivated: { session.splitPane("right"); root.keyUsed("splitRight") } }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("splitDown").hotkey); enabled: root.paired; onActivated: session.splitPane("down") }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("closePane").hotkey); enabled: root.paired; onActivated: { session.closePane(paneArea.focusedId); root.keyUsed("closePane") } }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("equalize").hotkey); enabled: paneArea.split; onActivated: session.equalizePanes() }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("swapPane").hotkey); enabled: paneArea.split; onActivated: session.swapPane() }
    Repeater {
        model: ["left", "right", "up", "down"]
        // A Shortcut is no Item: `parent` inside it is not the delegate, so the delegate's id names it.
        delegate: Item {
            id: paneKey
            required property string modelData
            required property int index
            Shortcut {
                sequence: KeyTable.qtSequences(KeyTable.binding("focusPane").hotkey)[paneKey.index] || ""
                enabled: paneArea.split
                onActivated: { session.focusPaneToward(paneKey.modelData); root.keyUsed("focusPane") }
            }
            Shortcut {
                sequence: KeyTable.qtSequences(KeyTable.binding("resizePane").hotkey)[paneKey.index] || ""
                enabled: paneArea.split
                onActivated: session.resizePane(paneKey.modelData)
            }
        }
    }
    Repeater {
        model: [-1, 1]
        delegate: Item {
            id: cycleKey
            required property int modelData
            required property int index
            Shortcut {
                sequence: KeyTable.qtSequences(KeyTable.binding("cyclePane").hotkey)[cycleKey.index] || ""
                enabled: paneArea.split
                onActivated: session.cyclePane(cycleKey.modelData)
            }
        }
    }
    // Ctrl+Shift+Enter: the focused window takes the whole frame, or gives it back (dockview's maximized group).
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("zoom").hotkey); enabled: paneArea.split || root.zoomedPane !== ""; onActivated: { root.toggleZoom(); root.keyUsed("zoom") } }
    // Ctrl+Shift+Space: window mode, the window keys without Super, until Esc (the web's `paneMode`).
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("paneMode").hotkey); enabled: root.paired; onActivated: { root.paneMode = !root.paneMode; root.keyUsed("paneMode") } }
    Repeater {
        model: ["left", "right", "up", "down"]
        delegate: Item {
            id: modeKey
            required property string modelData
            readonly property string key: modelData.charAt(0).toUpperCase() + modelData.slice(1)
            Shortcut { sequence: modeKey.key; enabled: root.paneMode; onActivated: session.focusPaneToward(modeKey.modelData) }
            Shortcut { sequence: "Shift+" + modeKey.key; enabled: root.paneMode; onActivated: session.resizePane(modeKey.modelData) }
        }
    }
    Shortcut { sequences: ["=", "Shift+="]; enabled: root.paneMode; onActivated: session.equalizePanes() }
    Shortcut { sequence: "["; enabled: root.paneMode; onActivated: session.cyclePane(-1) }
    Shortcut { sequence: "]"; enabled: root.paneMode; onActivated: session.cyclePane(1) }
    Shortcut { sequence: "Escape"; enabled: root.paneMode; onActivated: root.paneMode = false }
    // In window mode the keys are the window's. A text box that keeps the focus gets the keys a Shortcut would take
    // (Qt lets it claim them first): "=" was typed into the message box (live test, round 7), as arrows and [ ] would
    // move its caret. The focus waits on this item until the mode ends, then goes back.
    Item { id: paneModeKeys }
    property Item focusBeforePaneMode: null
    onPaneModeChanged: {
        if (paneMode) {
            focusBeforePaneMode = activeFocusItem
            paneModeKeys.forceActiveFocus()
        } else if (focusBeforePaneMode !== null) {
            focusBeforePaneMode.forceActiveFocus()
            focusBeforePaneMode = null
        }
    }
    // The keyboard through the chat list: the chat row `step` rows on from item `from` (-1: before the first) takes the
    // focus, scrolled into view; false when there is none that way.
    function focusChatRow(from, step) {
        const items = chatList.shown
        for (let index = from + step; index >= 0 && index < items.length; index += step) {
            if (items[index].kind !== "row") continue
            chatList.positionViewAtIndex(index, ListView.Contain)
            const loaded = chatList.itemAtIndex(index)
            if (loaded === null || loaded.item === null) return false
            loaded.item.forceActiveFocus(Qt.TabFocusReason)
            return true
        }
        return false
    }
    // Workspaces (#14 P5): new, close, reopen, next and previous, as the web's.
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("newTab").hotkey); enabled: root.paired; onActivated: session.newWorkspace() }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("closeTab").hotkey); enabled: root.paired; onActivated: {
        const open = JSON.parse(session.workspaces || "[]").find((each) => each.active)
        if (open) session.closeWorkspace(open.id)
        root.keyUsed("closeTab")
    } }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("reopenTab").hotkey); enabled: root.paired; onActivated: session.reopenWorkspace() }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("nextTab").hotkey); enabled: root.paired; onActivated: session.stepWorkspace(1) }
    Shortcut { sequences: KeyTable.qtSequences(KeyTable.binding("previousTab").hotkey); enabled: root.paired; onActivated: session.stepWorkspace(-1) }
    // Ctrl+Shift+D: the Dashboard, as the web app's full-page sheet.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("dashboard").hotkey)
        enabled: root.paired
        onActivated: root.openDashboard()
    }
    /** The dashboard in its window (`DashboardView`), while a workspace has it; null otherwise. */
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
    /** Ctrl+Shift+D, the rail's gauge, the palette: the dashboard's workspace (a new one named Dashboard if none). */
    function openDashboard(then) {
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
    /** The agent of a task's card, open in the Agents panel. */
    function showAgent(id) {
        panel = "agents"
        // After the panel has the agents of the chat it was pressed in, which a press in another window's chat changes.
        Qt.callLater(() => agentsPanel.openId = id)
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
    // A chat dragged from the list onto the windows (#2771), as the web's: where it would land is lit and named while it
    // is dragged (`panedrop.mjs`), and it opens there when let go.
    property var chatDrop: null
    /** Where a chat let go at `scene` (a point of the window) lands: its window, that window's box and the region; null off the windows. */
    function chatDropAt(scene) {
        const at = paneArea.mapFromItem(null, scene.x, scene.y)
        for (const pane of paneArea.paneList) {
            const place = paneArea.placeOf(pane)
            if (!place.shown) continue
            const box = { x: place.x * paneArea.width, y: place.y * paneArea.height,
                          width: place.width * paneArea.width, height: place.height * paneArea.height }
            const region = PaneDrop.regionAt(box.width, box.height, at.x - box.x, at.y - box.y)
            if (region === null) continue
            // A blank window takes the chat wherever it is let go (the web's `isBlank`); a file or the dashboard is no
            // chat's window, so the chat goes beside it.
            const chatWindow = !pane.filePath && !pane.dashboard
            const blank = chatWindow && !pane.threadId
            return { pane: pane, box: box, region: blank ? "center" : region === "center" && !chatWindow ? "right" : region }
        }
        return null
    }
    /** The session that shows window `id`'s chat; null while that window's own session is not there yet. */
    function paneSessionOf(id) {
        if (paneArea.firstPane !== null && paneArea.firstPane.id === id) return session
        for (let i = 0; i < extraPanes.count; ++i) {
            const item = extraPanes.itemAt(i)
            if (item !== null && item.paneId === id) return item.paneSession
        }
        return null
    }
    /** Opens chat `item` (a list row) where `drop` (`chatDropAt`) says: in that window's place, or split off its side. */
    function dropChat(drop, item) {
        const id = item.id
        const file = item.sessionFile || ""
        const shownIn = paneArea.paneList.find((each) => each.threadId === id)
        // Let go on its own window: that window takes the caret.
        if (shownIn !== undefined && shownIn.id === drop.pane.id) return session.focusPane(shownIn.id)
        // One window shows each chat: the one that shows it gives it up (the web's `dropChat`).
        if (shownIn !== undefined) session.closePane(shownIn.id)
        session.focusPane(drop.pane.id)
        if (drop.region === "center") {
            // The window keeps the chat with its file first: a chat opened by its id alone can fail to open again.
            session.setPaneChat(drop.pane.id, id, file)
            const own = root.paneSessionOf(drop.pane.id)
            if (own !== null) own.openChat(id, file)
            return
        }
        session.splitPane(drop.region)
        session.setPaneChat(paneArea.focusedId, id, file)
    }
    Rectangle {
        id: dropGuide
        parent: paneArea
        z: 100
        visible: root.chatDrop !== null
        readonly property var part: visible ? PaneDrop.guideOf(root.chatDrop.region) : ({ x: 0, y: 0, width: 0, height: 0 })
        x: visible ? root.chatDrop.box.x + part.x * root.chatDrop.box.width : 0
        y: visible ? root.chatDrop.box.y + part.y * root.chatDrop.box.height : 0
        width: visible ? part.width * root.chatDrop.box.width : 0
        height: visible ? part.height * root.chatDrop.box.height : 0
        radius: Theme.radius(6)
        color: "transparent"
        border.width: 2
        border.color: Theme.accent
        Rectangle { anchors.fill: parent; radius: parent.radius; color: Theme.accent; opacity: 0.12 }
        Label {
            anchors.centerIn: parent
            text: dropGuide.visible ? PaneDrop.LABELS[root.chatDrop.region] : ""
            color: Theme.t1
            font.pixelSize: Theme.px(12)
            font.weight: Font.Medium
            padding: 6
            leftPadding: 10
            rightPadding: 10
            background: Rectangle { radius: Theme.radius(6); color: Theme.panel; border.color: Theme.accent }
        }
    }
    // The link-loss banner stays out of brief network blips and offers the web app's recovery actions.
    ConnectionBanner {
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
    // Alt+M: the Models dialog (`ModelsDialog.qml`), each role's model, as the web's; it takes the open chat.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("modelHub").hotkey)
        enabled: root.paired && root.chatSession.chatId !== ""
        onActivated: modelsDialog.opened ? modelsDialog.close() : modelsDialog.show("")
    }
    ModelsDialog {
        id: modelsDialog
        session: root.chatSession
    }
    Palette {
        id: commandPalette
        parent: Overlay.overlay
        folder: root.chatFolder
        rows: root.paletteRows
        onSearched: (query, scope) => {
            if (query.trim() !== "" && (scope === "All" || scope === "Files") && root.chatSession.chatId !== "") paletteFiles.restart()
            if (query.trim() !== "" && (scope === "All" || scope === "Chats")) paletteMeaning.restart()
        }
    }
    // What the palette lists for the open chat: omp's commands and the models, read as it opens.
    Connections {
        target: commandPalette
        function onOpened() {
            const chat = root.chatSession
            if (chat.chatId === "") return
            if (chat.commands === "") chat.readCommands(false)
            chat.openModelMenu()
        }
    }
    // The folder's files and the chats by meaning for the palette's words, asked once typing pauses (the web's).
    Timer {
        id: paletteFiles
        interval: 120
        onTriggered: root.chatSession.searchFiles(commandPalette.query.trim())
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
        // The workspace's commands, as the web palette's (`WORKSPACE_COMMANDS`), with their keys.
        if (root.paired) {
            const shownTab = () => JSON.parse(session.workspaces || "[]").find((each) => each.active)
            const workspaceRuns = {
                splitRight: () => session.splitPane("right"),
                splitDown: () => session.splitPane("down"),
                zoom: () => root.toggleZoom(),
                closePane: () => session.closePane(paneArea.focusedId),
                swapPane: () => session.swapPane(),
                equalize: () => session.equalizePanes(),
                paneMode: () => root.paneMode = true,
                newTab: () => session.newWorkspace(),
                nextTab: () => session.stepWorkspace(1),
                previousTab: () => session.stepWorkspace(-1),
                renameTab: () => {
                    const open = shownTab()
                    if (!open) return
                    root.showList()
                    root.renamingWorkspace = open.id
                },
                closeTab: () => {
                    const open = shownTab()
                    if (open) session.closeWorkspace(open.id)
                },
                reopenTab: () => session.reopenWorkspace(),
            }
            for (const id of ["splitRight", "splitDown", "zoom", "closePane", "swapPane", "equalize", "paneMode", "newTab",
                              "nextTab", "previousTab", "renameTab", "closeTab", "reopenTab"])
                rows.push({ key: "workspace:" + id, group: "Commands", label: KeyTable.binding(id).label, keys: keycap(id),
                            run: workspaceRuns[id] })
        }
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
        rows.push({ key: "app:setup", group: "Commands", label: "Set up omp-app",
                    detail: "A few questions, then the settings that fit",
                    run: () => settingsSheet.openSetup() })
        // The focused chat's modes (`chatModes`): plan mode, its pause, a goal, the models, a secret.
        const chat = root.chatSession
        const view = root.frontView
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
        for (const [name, title] of [["usage", "Usage"], ["agents", "Agents"], ["progress", "Progress"], ["jobs", "Jobs"],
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
    // The side panel shown ("usage", "agents", "progress", "jobs", "workbench", "questions", "files", "ports", "access",
    // "file"), or none: each workspace's own, as the web's is a window of its workspace, kept with it.
    property string panel: ""
    /** The workspace `panel` belongs to, and the one whose panel is a file's viewer (which file is kept nowhere). */
    property string panelOf: ""
    property string fileIn: ""
    readonly property var frontWorkspace: {
        try { return JSON.parse(session.workspaces || "[]").find((each) => each.active) ?? null } catch (error) { return null }
    }
    onFrontWorkspaceChanged: showWorkspacePanel()
    function showWorkspacePanel() {
        if (frontWorkspace === null || frontWorkspace.id === panelOf) return
        panelOf = frontWorkspace.id
        panel = fileIn === panelOf && root.chatSession.viewedFile !== "" ? "file" : (frontWorkspace.panel ?? "")
    }
    // The panel a file's viewer took the place of (the front chat's `viewedFile`).
    property string panelBeforeFile: ""
    // The open file's name, for the panel's header (`viewedFile` is JSON: its last "/" fell inside the text).
    readonly property string viewedName: Files.viewedFile(root.chatSession.viewedFile)?.name ?? ""
    // The panel shown last, which Ctrl+Alt+B brings back (Workbench before any was shown); a file's viewer is not one.
    property string panelLast: "workbench"
    onPanelChanged: {
        if (panel !== "" && panel !== "file") panelLast = panel
        if (panel === "") panelFocus = false
        if (panel === "file") fileIn = panelOf
        else {
            if (fileIn === panelOf) fileIn = ""
            if (frontWorkspace !== null && frontWorkspace.id === panelOf && (frontWorkspace.panel ?? "") !== panel) session.keepPanel(panelOf, panel)
        }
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
    /** The side panel's names in its header (the rail's titles). */
    readonly property var panelTitles: ({ usage: "Usage", agents: "Agents", progress: "Progress", jobs: "Jobs",
        workbench: "Workbench", questions: "Questions", files: "Files", ports: "Ports", browser: "Browser", access: "Agent access" })
    /** The side panel has the focus (a press in it), not a window: its header's title is the bright one. */
    property bool panelFocus: false
    /** The window that has the whole frame (Ctrl+Shift+Enter), or "". Any change of the windows gives it back. */
    property string zoomedPane: ""
    function toggleZoom() { zoomedPane = zoomedPane === "" && paneArea.split ? paneArea.focusedId : "" }
    /** Window mode (Ctrl+Shift+Space): arrows go, Shift+arrows resize, = shares, [ ] cycle, Esc ends. */
    property bool paneMode: false
    /** Saves what the app did as one file (the palette's Save debug log, as Settings → App's). */
    readonly property PortCalls debugCalls: PortCalls {}
    function saveDebugLog() {
        debugCalls.call("A0.app", "debugReport", {}, (answer) => {
            const saved = JSON.parse(session.saveDownload(answer.fileName, answer.text))
            root.frontView.say(saved.error !== undefined ? "The debug log could not be saved: " + saved.error
                : "Saved " + saved.path.slice(saved.path.lastIndexOf("/") + 1) + " to your downloads. Attach it to an issue.")
        }, (words) => root.frontView.say(words !== "" ? words : "The debug log could not be saved. Try again."))
    }
    /** The workspace being renamed in the list (its id), or "". */
    property string renamingWorkspace: ""
    /** The chats the active workspace's windows show (each one's row in the list gets its dot). */
    readonly property var paneThreads: paneArea.layoutView === null ? [] : paneArea.layoutView.panes.map((each) => each.threadId || "").filter((id) => id !== "")
    /** The workspaces in the chat list (the web's `WorkspaceList`), named by their first chat's title, while it shows. */
    readonly property var workspaceItems: {
        let tabs = []
        try { tabs = JSON.parse(session.workspaces || "[]") } catch (error) { tabs = [] }
        return ChatList.workspaceItems(tabs, root.chatNames, search.text, root.foldedSections)
    }
    // Ctrl+1…8: that workspace; Ctrl+9: the last one (an app window's own keys).
    Repeater {
        model: 9
        Item {
            required property int index
            Shortcut {
                sequence: "Ctrl+" + (index + 1)
                enabled: root.paired
                onActivated: {
                    let tabs = []
                    try { tabs = JSON.parse(session.workspaces || "[]") } catch (error) { tabs = [] }
                    if (tabs.length === 0) return
                    const tab = index === 8 ? tabs[tabs.length - 1] : tabs[index]
                    if (tab !== undefined) session.activateWorkspace(tab.id)
                }
            }
        }
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("moveTabRight").hotkey)
        enabled: root.paired
        onActivated: session.moveWorkspace(1)
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("moveTabLeft").hotkey)
        enabled: root.paired
        onActivated: session.moveWorkspace(-1)
    }
    // Ctrl+Shift+Alt+T: the shown workspace's name, in its row (the list shown for it).
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("renameTab").hotkey)
        enabled: root.paired
        onActivated: {
            let tabs = []
            try { tabs = JSON.parse(session.workspaces || "[]") } catch (error) { tabs = [] }
            const shown = tabs.find((tab) => tab.active)
            if (shown === undefined) return
            root.showList()
            root.renamingWorkspace = shown.id
        }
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
    // Alt+A: the web's Agent Hub; here the Agents panel, shown or put away.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("agentHub").hotkey)
        enabled: root.paired
        onActivated: root.togglePanel("agents")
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
                    text: session.state === "starting" ? "omp app" : "Pair with your server"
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
                    readonly property var shown: root.workspaceItems.concat(ChatList.listItems(root.chatSections, search.text, root.foldedSections))
                    KeyedRows {
                        id: chatRows
                        view: chatList
                        atOnce: 6
                        items: chatList.shown
                        keyOf: (item) => item.kind + " " + (item.kind === "header" ? item.label : item.kind === "workspace" ? item.tab.id : item.id)
                    }
                    model: chatRows.model
                    ScrollBar.vertical: AppScrollBar {}
                    // The tours' "tabs": the Workspaces section (its header and rows, the web's `WorkspaceList`), an
                    // empty item over them, placed again while a tour runs (rows are made and moved as the list scrolls).
                    Item {
                        id: workspacesArea
                        objectName: "tabs"
                        parent: chatList.contentItem
                        visible: height > 0
                        width: chatList.width
                        function place() {
                            const first = root.workspaceItems.length > 0 ? chatList.itemAtIndex(0) : null
                            const last = root.workspaceItems.length > 0 ? chatList.itemAtIndex(root.workspaceItems.length - 1) : null
                            y = first === null || last === null ? 0 : first.y
                            height = first === null || last === null ? 0 : last.y + last.height - first.y
                        }
                        Timer { interval: 200; repeat: true; running: tourOverlay.visible; triggeredOnStart: true; onTriggered: workspacesArea.place() }
                    }
                    delegate: Loader {
                        id: entry
                        required property string json
                        required property int index
                        readonly property var modelData: JSON.parse(json)
                        width: ListView.view.width
                        sourceComponent: modelData.kind === "header" ? sectionHeader : modelData.kind === "workspace" ? workspaceRow : chatRow
                        Component {
                            id: sectionHeader
                            // The web's `Section` head: 12 px above, then a 24 px line with the name (12 px, medium, t3)
                            // and a chevron turned down while open; Workspaces has its + at the right.
                            Item {
                                height: 36
                                Accessible.role: entry.modelData.foldable ? Accessible.Button : Accessible.StaticText
                                Accessible.name: entry.modelData.label
                                Item {
                                    anchors.left: parent.left
                                    anchors.right: parent.right
                                    anchors.bottom: parent.bottom
                                    height: 24
                                    HoverHandler { id: headHover; enabled: entry.modelData.foldable }
                                    TapHandler {
                                        enabled: entry.modelData.foldable
                                        onTapped: session.foldSection(entry.modelData.label)
                                    }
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
                                            visible: entry.modelData.foldable
                                            anchors.verticalCenter: parent.verticalCenter
                                            shape: "chevron-right"
                                            size: 12
                                            rotation: entry.modelData.folded ? 0 : 90
                                            color: headHover.hovered ? Theme.t2 : Theme.t3
                                        }
                                    }
                                    ToolButton {
                                        id: newWorkspaceButton
                                        visible: entry.modelData.label === "Workspaces"
                                        anchors.right: parent.right
                                        anchors.verticalCenter: parent.verticalCenter
                                        implicitWidth: 24
                                        implicitHeight: 24
                                        Accessible.name: "New workspace"
                                        ToolTip.visible: hovered
                                        ToolTip.delay: Theme.tipDelay
                                        ToolTip.text: "New workspace"
                                        onClicked: session.newWorkspace()
                                        contentItem: Item {
                                            Icon { anchors.centerIn: parent; shape: "plus"; size: 14; color: newWorkspaceButton.hovered ? Theme.t1 : Theme.t3 }
                                        }
                                        background: Rectangle { radius: Theme.radius(4); color: newWorkspaceButton.hovered ? Theme.l1 : "transparent" }
                                    }
                                }
                            }
                        }
                        Component {
                            id: workspaceRow
                            // A workspace in the list (the web's `WorkspaceList`): its window mark, its name (its first
                            // chat's title), the selected one on the l2 fill; Pin and × while hovered (a pinned one's pin
                            // always), Pin keeping it from closing by itself.
                            Rectangle {
                                id: wsRow
                                readonly property var tab: entry.modelData.tab
                                readonly property bool renaming: root.renamingWorkspace === tab.id
                                height: 32
                                radius: Theme.radius(6)
                                color: tab.active ? Theme.l2 : wsHover.hovered ? Theme.l1 : "transparent"
                                Accessible.role: Accessible.PageTab
                                Accessible.name: entry.modelData.label
                                HoverHandler { id: wsHover; acceptedDevices: Theme.pointers }
                                // A click shows it, a double click renames it, a middle click closes it.
                                TapHandler {
                                    enabled: !wsRow.renaming
                                    onTapped: session.activateWorkspace(wsRow.tab.id)
                                    onDoubleTapped: root.renamingWorkspace = wsRow.tab.id
                                }
                                TapHandler { acceptedDevices: Theme.pointers; acceptedButtons: Qt.MiddleButton; onTapped: session.closeWorkspace(wsRow.tab.id) }
                                ToolTip.visible: wsHover.hovered && wsRow.tab.preview === true && !wsRow.renaming
                                ToolTip.delay: Theme.tipDelay
                                ToolTip.text: "Preview: the next chat you open from the list takes its place. Type in it, or pin it, to keep it."
                                RowLayout {
                                    anchors.fill: parent
                                    anchors.leftMargin: 8
                                    anchors.rightMargin: 4
                                    spacing: 8
                                    Icon { visible: !wsRow.renaming; shape: "app-window"; size: 14; color: Theme.t3 }
                                    Label {
                                        visible: !wsRow.renaming
                                        Layout.fillWidth: true
                                        text: entry.modelData.label
                                        textFormat: Text.PlainText
                                        elide: Text.ElideRight
                                        color: wsRow.tab.active || wsHover.hovered ? Theme.t1 : Theme.t2
                                        font.pixelSize: Theme.body
                                        // A preview, which the next chat opened takes the place of, in italics.
                                        font.italic: wsRow.tab.preview === true
                                    }
                                    // Enter keeps the name, Esc leaves it; an empty name goes back to its first chat's title.
                                    // It and the buttons are made as they are wanted, as a chat's row's.
                                    Loader { Layout.fillWidth: true; active: wsRow.renaming && wsRow.visible; visible: active; sourceComponent: wsName }
                                    Component { id: wsName; TextField {
                                        Accessible.name: "Rename the workspace"
                                        color: Theme.t1
                                        selectionColor: Theme.accentFill
                                        selectedTextColor: "#ffffff"
                                        font.pixelSize: Theme.body
                                        leftPadding: 4
                                        rightPadding: 4
                                        background: Rectangle { radius: Theme.radius(4); color: Theme.panel; border.color: Theme.accent }
                                        property bool done: false
                                        function finish(keep) {
                                            if (done || !wsRow.renaming) return
                                            done = true
                                            // The rename makes the list again at once, and this row with it: take what it
                                            // needs first and end the editing before, or `root` is gone by the next line
                                            // (0.2.15: "root is undefined", an empty editor left).
                                            const id = wsRow.tab.id
                                            const name = text
                                            const app = session
                                            root.renamingWorkspace = ""
                                            if (keep) app.renameWorkspace(id, name)
                                        }
                                        Component.onCompleted: {
                                            text = wsRow.tab.title || entry.modelData.label
                                            forceActiveFocus()
                                            selectAll()
                                        }
                                        Keys.onReturnPressed: finish(true)
                                        Keys.onEnterPressed: finish(true)
                                        Keys.onEscapePressed: finish(false)
                                        onActiveFocusChanged: if (!activeFocus) finish(true)
                                    } }
                                    Loader {
                                        Layout.preferredWidth: 24
                                        Layout.preferredHeight: 24
                                        visible: !wsRow.renaming
                                        active: wsRow.tab.pinned === true || wsHover.hovered
                                        sourceComponent: wsPinButton
                                    }
                                    Component { id: wsPinButton; ToolButton {
                                        id: wsPin
                                        implicitWidth: 24
                                        implicitHeight: 24
                                        Accessible.name: "Pin workspace"
                                        Accessible.checked: wsRow.tab.pinned === true
                                        ToolTip.visible: hovered
                                        ToolTip.delay: Theme.tipDelay
                                        ToolTip.text: wsRow.tab.pinned ? "Pinned: " + entry.modelData.label + " never closes by itself. Click to unpin."
                                                                       : "Pin " + entry.modelData.label + ": it never closes by itself"
                                        onClicked: session.pinWorkspace(wsRow.tab.id, !wsRow.tab.pinned)
                                        contentItem: Item {
                                            Icon { anchors.centerIn: parent; shape: wsRow.tab.pinned ? "pin-filled" : "pin"; size: 12; color: wsPin.hovered ? Theme.t1 : Theme.t3 }
                                        }
                                        background: Rectangle { radius: Theme.radius(4); color: wsPin.hovered ? Theme.l2 : "transparent" }
                                    } }
                                    Loader {
                                        Layout.leftMargin: -8
                                        Layout.preferredWidth: 24
                                        Layout.preferredHeight: 24
                                        visible: !wsRow.renaming
                                        active: wsHover.hovered
                                        sourceComponent: wsCloseButton
                                    }
                                    Component { id: wsCloseButton; ToolButton {
                                        id: wsClose
                                        implicitWidth: 24
                                        implicitHeight: 24
                                        Accessible.name: "Close workspace"
                                        ToolTip.visible: hovered
                                        ToolTip.delay: Theme.tipDelay
                                        ToolTip.text: "Close the workspace " + entry.modelData.label
                                        onClicked: session.closeWorkspace(wsRow.tab.id)
                                        contentItem: Item {
                                            Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: wsClose.hovered ? Theme.t1 : Theme.t3 }
                                        }
                                        background: Rectangle { radius: Theme.radius(4); color: wsClose.hovered ? Theme.l2 : "transparent" }
                                    } }
                                }
                            }
                        }
                        Component {
                            id: chatRow
                            ChatListRow {
                                item: entry.modelData
                                session: root.chatSession
                                appSession: root.appSession
                                // The window's chat under the dashboard is not the one in use (it does not show).
                                covered: root.chatSession === root.appSession && paneArea.firstPane !== null && paneArea.firstPane.dashboard
                                shown: root.paneThreads.indexOf(entry.modelData.id) !== -1
                                onOpenWanted: (id, file, how) => root.openChat(id, file, how)
                                onDragMoved: (scene) => root.chatDrop = root.chatDropAt(scene)
                                onDragDropped: (scene) => {
                                    const drop = root.chatDropAt(scene)
                                    root.chatDrop = null
                                    if (drop !== null) root.dropChat(drop, entry.modelData)
                                }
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

        // The windows' column (`my-1.5 mr-1.5`, and `ml-1.5` with no list beside it).
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.topMargin: 6
            Layout.bottomMargin: 6
            Layout.rightMargin: 6
            Layout.leftMargin: root.listVisible ? 0 : 6
        // The panes (#14): the window's first pane is this window's chat view and session; each other pane has its
        // own (`PaneExtra`). The layout is the window session's (`session.panes`), kept on this computer.
        // Every window of the workspace and the side panel in one frame (the web's `main`): 12 px corners, a line of l2,
        // the windows' surface; 1 px lines between the windows. With more than one, each has its header.
        Rectangle {
            id: paneFrame
            objectName: "pane-frame"
            Layout.fillWidth: true
            Layout.fillHeight: true
            radius: Theme.radius(12)
            // Its line is drawn once, over the windows (below).
            color: Theme.panel
            border.width: 0
            /** Each window gets its header while the frame holds more than one (the side panel counts). */
            readonly property bool headed: (root.zoomedPane !== "" ? 1 : paneArea.paneList.length) + (root.panel !== "" ? 1 : 0) > 1
            // The workspaces (#14 P5), as the web's tab strip, over the windows while the chat list is hidden: the button that brings it back starts the row (the web's `TabStrip` `strip`).
            RowLayout {
                id: tabStrip
                x: 7
                y: 1
                width: parent.width - 14
                height: 36
                visible: !root.listVisible
                spacing: 2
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
                WorkspaceStrip {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    appSession: session
                    chats: root.namedChats
                    openTitle: root.openTitle
                    renaming: root.renamingWorkspace
                    onRenameWanted: (id) => root.renamingWorkspace = id
                }
            }
            RowLayout {
                // The tours' "workspace": the frame's windows and side panel, as the web's `<main data-tour="workspace">`.
                objectName: "workspace"
                anchors.fill: parent
                anchors.margins: 1
                anchors.topMargin: tabStrip.visible ? 37 : 1
                spacing: 0
                Item {
                    id: paneArea
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    readonly property var layoutView: {
                        try { return JSON.parse(session.panes || "null") } catch (error) { return null }
                    }
                    readonly property var paneList: layoutView === null ? [] : layoutView.panes
                    readonly property var firstPane: paneList.length > 0 ? paneList[0] : null
                    readonly property string focusedId: layoutView === null ? "" : layoutView.focused
                    readonly property bool split: paneList.length > 1
                    /** Where a window is drawn: its place in the layout, or the whole frame while it is zoomed (the others then hidden). */
                    function placeOf(pane) {
                        if (pane === null) return { x: 0, y: 0, width: 1, height: 1, shown: true }
                        if (root.zoomedPane === "") return { x: pane.x, y: pane.y, width: pane.width, height: pane.height, shown: true }
                        return { x: 0, y: 0, width: 1, height: 1, shown: pane.id === root.zoomedPane }
                    }
                    onPaneListChanged: if (root.zoomedPane !== "" && !paneList.some((each) => each.id === root.zoomedPane)) root.zoomedPane = ""
                    /** Bumped when a pane's own session comes or goes, so `focusedSession` is read again. */
                    property int sessionsChanged: 0
                    readonly property var focusedSession: {
                        sessionsChanged
                        if (!split || firstPane === null || focusedId === firstPane.id) return session
                        for (let i = 0; i < extraPanes.count; ++i) {
                            const item = extraPanes.itemAt(i)
                            // A file's window has no chat of its own: the panel stays with the first window's.
                            if (item !== null && item.paneId === focusedId && item.view !== null) return item.paneSession
                        }
                        return session
                    }
                    /** The view of the chat you are in, as `focusedSession` is its session. */
                    readonly property var focusedView: {
                        sessionsChanged
                        if (!split || firstPane === null || focusedId === firstPane.id) return chatView
                        for (let i = 0; i < extraPanes.count; ++i) {
                            const item = extraPanes.itemAt(i)
                            if (item !== null && item.paneId === focusedId && item.view !== null) return item.view
                        }
                        return chatView
                    }
                    /** Every window's session that shows a chat. */
                    function chatSessions() {
                        const out = [session]
                        for (let i = 0; i < extraPanes.count; ++i) {
                            const item = extraPanes.itemAt(i)
                            if (item !== null && item.view !== null) out.push(item.paneSession)
                        }
                        return out
                    }
                    function sync() {
                        const wanted = paneList
                        for (let i = paneModel.count - 1; i >= 0; --i) {
                            if (!wanted.some((each) => each.id === paneModel.get(i).paneId)) paneModel.remove(i)
                        }
                        wanted.forEach((each, index) => {
                            const values = { paneId: each.id, first: index === 0, focused: each.id === focusedId,
                                             threadId: each.threadId || "", sessionFile: each.sessionFile || "",
                            fileFolder: each.fileFolder || "", filePath: each.filePath || "", dashboard: each.dashboard === true,
                                             px: each.x, py: each.y, pw: each.width, ph: each.height }
                            let at = -1
                            for (let i = 0; i < paneModel.count; ++i) if (paneModel.get(i).paneId === each.id) at = i
                            if (at < 0) paneModel.append(values)
                            else for (const key in values) paneModel.setProperty(at, key, values[key])
                        })
                        // The window's own chat follows the first pane's; one that keeps no chat (another workspace's, or a
                        // blank one in place of the only window closed) shows a blank window.
                        // Under the dashboard the window's chat does not show: it is left as it is (opening a chat there
                        // goes to a workspace of its own, `Session::open_chat`), and a chat the dashboard's pane was left
                        // holding is not opened hidden under it. The layout keeps no chat for a new one nothing was sent
                        // in: it stays in the pane it was asked for in, and is there again when that pane is (it gave way
                        // to a blank window, its words with it, at any change of the layout, Dec 23).
                        if (firstPane !== null && !firstPane.dashboard) {
                            const own = session.newChatIn
                            const again = paneArea.newChats[firstPane.id] === true
                            // One a message went in is that pane's own chat once it has its id (`Session::give_pane_chat`): it is
                            // not made anew there.
                            if (own !== "" && own !== firstPane.id && PaneKeep.keptChat("sent", session.transcript) === null) paneArea.newChats[own] = true
                            delete paneArea.newChats[firstPane.id]
                            if (firstPane.threadId) {
                                if (firstPane.threadId !== session.chatId) session.openChat(firstPane.threadId, firstPane.sessionFile || "")
                            } else if (own !== firstPane.id) {
                                if (again) session.newChat()
                                else if (session.chatId !== "" || session.fresh) session.blankChat()
                            }
                        }
                        sessionsChanged++
                    }
                    /** The panes left on a new chat nothing was sent in (`session.newChatIn`): it is there again with them. */
                    property var newChats: ({})
                    Binding { target: session; property: "homePane"; value: paneArea.firstPane === null ? "" : paneArea.firstPane.id }
                    ListModel { id: paneModel }
                    ListModel { id: handleModel }
                    // The first pane keeps the window's chat: a new one once it has something in it (`PaneKeep.keptChat`), any
                    // other from the click on.
                    function keepWindowChat() {
                        if (firstPane === null || firstPane.dashboard) return
                        const wanted = session.fresh ? PaneKeep.keptChat(session.chatId, session.transcript) : session.chatId
                        const known = wanted === (firstPane.threadId || "") && (wanted === "" || !!firstPane.sessionFile)
                        if (wanted !== null && !known) session.setPaneChat(firstPane.id, wanted, "")
                    }
                    function syncHandles() {
                        const wanted = (layoutView === null ? [] : layoutView.handles).map((each) => ({
                            key: JSON.stringify(each.path) + "/" + each.index, pathJson: JSON.stringify(each.path),
                            boundary: each.index, row: each.row, at: each.at, from: each.from, to: each.to }))
                        for (let i = handleModel.count - 1; i >= 0; --i) {
                            if (!wanted.some((each) => each.key === handleModel.get(i).key)) handleModel.remove(i)
                        }
                        wanted.forEach((each) => {
                            let found = -1
                            for (let i = 0; i < handleModel.count; ++i) if (handleModel.get(i).key === each.key) found = i
                            if (found < 0) handleModel.append(each)
                            else for (const field in each) handleModel.setProperty(found, field, each[field])
                        })
                    }
                    Connections {
                        target: session
                        function onPanesChanged() {
                            paneArea.sync()
                            paneArea.syncHandles()
                        }
                        function onChatIdChanged() { paneArea.keepWindowChat() }
                // Another server: its own workspaces (each server keeps its own, as each server's page does).
                function onServerChanged() { if (session.server !== "") session.restorePanes() }
                        // The look's idle close (another device's choice, or this computer's own look): kept here too.
                        function onLookChanged() {
                            const hours = Look.closeAfterOf(Look.readLook(session.look))
                            if (hours !== null && hours !== session.closeAfter) session.chooseCloseAfter(hours)
                        }
                        function onTranscriptChanged() { paneArea.keepWindowChat() }
                    }
                    Component.onCompleted: session.restorePanes()

                    // The first window's header, while the frame holds more than one.
                    PaneHeader {
                        id: firstHeader
                        readonly property var place: paneArea.placeOf(paneArea.firstPane)
                        visible: paneFrame.headed && place.shown && !(chatView.visible && chatView.empty)
                        x: place === null ? 0 : place.x * paneArea.width
                        y: place === null ? 0 : place.y * paneArea.height
                        width: (place === null ? 1 : place.width) * paneArea.width
                        title: paneArea.firstPane !== null && paneArea.firstPane.dashboard ? "Dashboard" : root.openTitle !== "" ? root.openTitle : "New chat"
                        active: paneArea.firstPane !== null && paneArea.focusedId === paneArea.firstPane.id && !root.panelFocus
                        onPressed: if (paneArea.firstPane !== null) session.focusPane(paneArea.firstPane.id)
                        onCloseWanted: if (paneArea.firstPane !== null) session.closePane(paneArea.firstPane.id)
                    }
                    ChatView {
                        id: chatView
                        readonly property var place: paneArea.placeOf(paneArea.firstPane)
                        // The first window shows the dashboard instead while the layout gives it that (below).
                        visible: place.shown && !(paneArea.firstPane !== null && paneArea.firstPane.dashboard)
                        readonly property real headerRoom: paneFrame.headed && !empty ? firstHeader.height : 0
                        closable: paneFrame.headed
                        onCloseWanted: if (paneArea.firstPane !== null) session.closePane(paneArea.firstPane.id)
                        x: place === null ? 0 : place.x * paneArea.width
                        y: (place === null ? 0 : place.y * paneArea.height) + headerRoom
                        width: (place === null ? 1 : place.width) * paneArea.width
                        height: (place === null ? 1 : place.height) * paneArea.height - headerRoom
                        session: root.appSession
                        chatFolder: session.chatFolder || session.folder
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
                    // The dashboard, in the first window's place when the layout puts it there (the web's dashboard pane).
                    Loader {
                        id: firstDashboard
                        readonly property bool wanted: paneArea.firstPane !== null && paneArea.firstPane.dashboard === true
                        function tell() {
                            if (item === null) return
                            if (wanted) root.dashboardView = item
                            else if (root.dashboardView === item) root.dashboardView = null
                        }
                        active: wanted || root.dashboardAhead
                        // Also when it is opened before all of it is made: the rest at once held the window still for 0.9 s.
                        asynchronous: true
                        onWantedChanged: {
                            // Opened sooner than that, it stays from then on.
                            if (wanted) root.dashboardAhead = true
                            tell()
                        }
                        onLoaded: tell()
                        x: chatView.x
                        y: chatView.y
                        width: chatView.width
                        height: chatView.height
                        visible: wanted && chatView.place.shown
                        WaitProbe {
                            name: "dashboard: the page"
                            screen: "dashboard"
                            waiting: firstDashboard.visible && firstDashboard.item === null
                        }
                        Label {
                            anchors.centerIn: parent
                            // Its first parts are drawn while the others are still being made: these words stood over them.
                            visible: firstDashboard.item === null && firstDashboard.children.length <= 2
                            text: "Opening the dashboard…"
                            color: Theme.t3
                            font.pixelSize: Theme.small
                        }
                        sourceComponent: DashboardView {
                            appSession: session
                            folder: root.chatFolder
                            readonly property bool open: JSON.parse(session.workspaces || "[]").some((each) => each.dashboard === true)
                            onOpenChanged: if (!open) fresh = true
                            onWorkbenchWanted: root.panel = "workbench"
                            onSaid: (text) => chatView.say(text)
                            Component.onDestruction: if (root.dashboardView === this) root.dashboardView = null
                        }
                    }
                    PressWatch {
                        x: chatView.x
                        y: chatView.y
                        width: chatView.width
                        height: chatView.height
                        visible: paneFrame.headed
                        onPressed: {
                            root.panelFocus = false
                            if (paneArea.firstPane !== null && paneArea.focusedId !== paneArea.firstPane.id)
                                session.focusPane(paneArea.firstPane.id)
                        }
                    }
                    // Window mode's outline: the window its keys act on, ringed in the accent (`PaneModeOutline`).
Rectangle {
    readonly property var focusedPlace: {
        const pane = paneArea.paneList.find((each) => each.id === paneArea.focusedId)
        return paneArea.placeOf(pane === undefined ? null : pane)
    }
    visible: root.paneMode
    z: 30
    x: focusedPlace.x * paneArea.width
    y: focusedPlace.y * paneArea.height
    width: focusedPlace.width * paneArea.width
    height: focusedPlace.height * paneArea.height
    color: "transparent"
    border.width: 2
    border.color: Theme.accent
}
// The dividers between panes (#14): drag one to share its two panes' room differently.
                    Repeater {
                        // A model kept by key, so the divider being dragged stays the same item while the layout changes.
                        model: handleModel
                        delegate: MouseArea {
                            id: divider
                            visible: root.zoomedPane === ""
                            required property string key
                            required property string pathJson
                            required property int boundary
                            required property bool row
                            required property real at
                            required property real from
                            required property real to
                            z: 2
                            x: row ? at * paneArea.width - 4 : from * paneArea.width
                            y: row ? from * paneArea.height : at * paneArea.height - 4
                            width: row ? 8 : (to - from) * paneArea.width
                            height: row ? (to - from) * paneArea.height : 8
                            cursorShape: row ? Qt.SplitHCursor : Qt.SplitVCursor
                            hoverEnabled: true
                            Accessible.role: Accessible.Separator
                            Accessible.name: "Drag to resize the windows"
                            onPositionChanged: (mouse) => {
                                if (!pressed) return
                                const here = mapToItem(paneArea, mouse.x, mouse.y)
                                const where = row ? here.x / paneArea.width : here.y / paneArea.height
                                session.dragPaneDivider(pathJson, boundary, where)
                            }
                            // The 1 px line between the windows (the accent while it is dragged or pointed at).
                            Rectangle {
                                anchors.centerIn: parent
                                width: divider.row ? (divider.containsMouse || divider.pressed ? 2 : 1) : parent.width
                                height: divider.row ? parent.height : (divider.containsMouse || divider.pressed ? 2 : 1)
                                color: divider.containsMouse || divider.pressed ? Theme.accent : Theme.l2
                            }
                        }
                    }
                    Repeater {
                        id: extraPanes
                        model: paneModel
                        delegate: PaneExtra {
                            required property real px
                            required property real py
                            required property real pw
                            required property real ph
                            readonly property bool zoomedAway: root.zoomedPane !== "" && root.zoomedPane !== paneId
                            readonly property bool zoomedIn: root.zoomedPane === paneId
                            x: zoomedIn ? 0 : px * paneArea.width
                            y: zoomedIn ? 0 : py * paneArea.height
                            width: (zoomedIn ? 1 : pw) * paneArea.width
                            height: (zoomedIn ? 1 : ph) * paneArea.height
                            opacity: zoomedAway ? 0 : 1
                            enabled: !zoomedAway
                            headed: paneFrame.headed
                            chats: root.namedChats
                            sideFocused: root.panelFocus
                            onPressedIn: root.panelFocus = false
                            onDashboardMade: (view) => root.dashboardView = view
                            onDashboardGone: (view) => { if (root.dashboardView === view) root.dashboardView = null }
                            chatFolder: root.chatFolder
                            windowSession: session
                            onPaneSessionChanged: paneArea.sessionsChanged++
                            onOpenThread: (id) => {
                                root.panel = "workbench"
                                workbench.openThread(id)
                            }
                            onHubWanted: (role) => modelsDialog.show(role)
                            onSetupWanted: (text) => settingsSheet.reviewSetup(text)
                            onPanelWanted: (name) => root.panel = name
                            onPaletteWanted: commandPalette.opened ? commandPalette.close() : commandPalette.open()
                            onKeyUsed: (key) => root.keyUsed(key)
                            onNameWanted: (chatSession) => root.nameIfUnknown(chatSession)
                            onChatNamed: (threadId, title) => root.noteChatNames([{ id: threadId, title: title }])
                        }
                    }
                }
                Rectangle { visible: root.panel !== ""; Layout.fillHeight: true; implicitWidth: 1; color: Theme.l2 }
                // The side panel (Agents, Progress, Jobs, Workbench, Agent access, or a file a link opened), beside the chat.
                Rectangle {
                    id: sidePanel
                    objectName: "side-panel"
                    readonly property string column: root.panel === "file" ? "file" : "panel"
                    Layout.fillHeight: true
                    Layout.preferredWidth: root.panel === "file" ? root.fileWidth : root.panelWidth
                    visible: root.panel !== ""
                    color: Theme.panel
                    // Its header while the frame holds more than one window: the panel's name, × puts it away.
                    PaneHeader {
                        id: sideHeader
                        z: 5
                        visible: paneFrame.headed
                        width: parent.width
                        title: root.panel === "file" ? root.viewedName : (root.panelTitles[root.panel] || "")
                        active: root.panelFocus
                        onPressed: root.panelFocus = true
                        onCloseWanted: root.panel = ""
                    }
                    // A press in the panel gives it the focus, and goes on to what was pressed.
                    PressWatch {
                        anchors.fill: parent
                        z: 6
                        visible: paneFrame.headed
                        onPressed: root.panelFocus = true
                    }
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
                        onResized: (px) => {
                            if (sidePanel.column === "file") root.fileWidth = px
                            else root.panelWidth = px
                        }
                        onSettled: (px) => session.keepWidth(sidePanel.column, px)
                        onReset: {
                            if (sidePanel.column === "file") root.fileWidth = root.fileOwn
                            else root.panelWidth = root.panelOwn
                            session.keepWidth(sidePanel.column, 0)
                        }
                    }
                    StackLayout {
                        anchors.fill: parent
                        anchors.topMargin: paneFrame.headed ? sideHeader.height : 0
                        currentIndex: root.panel === "access" ? 1 : root.panel === "file" ? 2 : root.panel === "agents" ? 3
                                    : root.panel === "progress" ? 4 : root.panel === "jobs" ? 5 : root.panel === "usage" ? 6
                                    : root.panel === "questions" ? 7 : root.panel === "ports" ? 8 : root.panel === "files" ? 9
                                    : root.panel === "browser" ? 10 : 0
                        Workbench {
                            id: workbench
                            objectName: "workbench-panel"
                            session: root.appSession
                            chat: root.chatSession
                            folder: root.chatFolder
                            onSaid: (text) => root.frontView.say(text)
                        }
                        AccessPanel {
                            objectName: "access-panel"
                            session: root.appSession
                            chats: root.chats
                            current: root.chatSession.chatId
                            onOpenChat: (threadId) => {
                                const row = root.chats.find((chat) => chat.id === threadId)
                                root.openChat(threadId, row && row.sessionFile ? row.sessionFile : "")
                            }
                        }
                        // The file viewer's place while Files does not show (the viewer is below).
                        Item {
                            id: fileSlot
                        }
                        AgentsPanel {
                            id: agentsPanel
                            session: root.chatSession
                            details: root.chatDetails
                        }
                        ProgressPanel {
                            id: progressPanel
                            objectName: "progress-panel"
                            session: root.chatSession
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
                            session: root.chatSession
                            shown: root.panel === "jobs"
                        }
                        UsagePanel {
                            session: root.chatSession
                            shown: root.panel === "usage"
                        }
                        QuestionsPanel {
                            objectName: "questions"
                            session: root.chatSession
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
                            session: root.chatSession
                            folder: root.chatFolder
                            shown: root.panel === "files"
                            onMention: (text) => root.frontView.insertText(text)
                        }
                        BrowserPanel {
                            session: root.appSession
                        }
                    }
                    // One viewer for the front chat's open file (`viewedFile`), so its unsaved edits stay one: in the Files panel's
                    // preview while Files shows, else in the side panel's place for it.
                    FileViewer {
                        parent: root.panel === "files" ? filesPanel.preview : fileSlot
                        anchors.fill: parent
                        session: root.chatSession
                        knownIds: workbench.knownIds
                        tabbable: true
                        onOpenAsTab: (folder, path) => {
                            session.openFileBeside(folder, path)
                            root.panelFocus = false
                        }
                        onOpenThread: (id) => {
                            root.panel = "workbench"
                            workbench.openThread(id)
                        }
                        onSaid: (text) => root.frontView.say(text)
                    }
                }
            }
            // Window mode's keys while it is on (the web's `pane-mode` status): a popover-coloured card 48 px from the
            // frame's top, over the dividers, under the windows' titles' reach, letting every click through.
            Rectangle {
                visible: root.paneMode
                z: 30
                anchors.top: parent.top
                anchors.topMargin: 48
                anchors.horizontalCenter: parent.horizontalCenter
                width: Math.min(parent.width - 24, paneModeRow.implicitWidth + 24)
                height: paneModeRow.implicitHeight + 16
                radius: Theme.radius(8)
                color: Theme.pop
                border.color: Theme.l2
                Accessible.role: Accessible.StatusBar
                Accessible.name: "Window mode"
                Row {
                    id: paneModeRow
                    anchors.centerIn: parent
                    spacing: 12
                    Label { text: "Window mode"; color: Theme.t1; font.pixelSize: Theme.small; font.weight: Font.Medium }
                    Repeater {
                        model: [
                            { keys: ["← → ↑ ↓"], does: "go" },
                            { keys: ["Shift + arrow"], does: "resize" },
                            { keys: ["="], does: "share the space" },
                            { keys: ["[", "]"], does: "previous, next" },
                            { keys: ["Esc"], does: "done" }
                        ]
                        delegate: Row {
                            required property var modelData
                            spacing: 4
                            Repeater {
                                model: modelData.keys
                                delegate: Rectangle {
                                    required property string modelData
                                    anchors.verticalCenter: parent.verticalCenter
                                    width: keyWords.implicitWidth + 8
                                    height: keyWords.implicitHeight + 2
                                    radius: 2
                                    color: "transparent"
                                    border.color: Theme.l2
                                    Label { id: keyWords; anchors.centerIn: parent; text: modelData; color: Theme.t1; font.family: Theme.mono; font.pixelSize: 11 }
                                }
                            }
                            Label { anchors.verticalCenter: parent.verticalCenter; text: modelData.does; color: Theme.t2; font.pixelSize: Theme.small }
                        }
                    }
                }
            }
            // The frame's corners: the page's colour outside each arc, over what the windows draw there, then the line.
            Repeater {
                model: 4
                Shape {
                    required property int index
                    readonly property real r: paneFrame.radius
                    z: 20
                    width: r
                    height: r
                    x: index % 2 === 0 ? 0 : paneFrame.width - r
                    y: index < 2 ? 0 : paneFrame.height - r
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
                radius: paneFrame.radius
                color: "transparent"
                border.color: Theme.l2
            }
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
                    { name: "agents", title: "Agents", icon: "bot" },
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
                readonly property int waiting: root.onDashboard ? 0 : workbench.waitingCount
                readonly property string lit: waiting > 0 ? "waits" : !root.onDashboard && workbench.newCount > 0 ? "news" : "quiet"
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
                property int questions: 0
                property int due: 0
                readonly property int waiting: questions + due + session.threadsWaiting
                readonly property PortCalls calls: PortCalls {}
                function readQuestions() {
                    calls.call("A0.questions", "list", {}, (listed) => dashboardButton.questions = Dash.openQuestionsIn(listed), () => {})
                }
                function readTodos() {
                    calls.call("A0.todos", "list", {}, (board) => dashboardButton.due = Dash.dueIn(board), () => {})
                }
                Connections {
                    target: session
                    function onWaitingChanged() { dashboardButton.readQuestions(); dashboardButton.readTodos() }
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
                onClicked: root.openDashboard()
                contentItem: Item {
                    Icon {
                        anchors.centerIn: parent
                        shape: "gauge"
                        color: dashboardButton.hovered ? Theme.t1 : Theme.t3
                    }
                    RailCount { count: dashboardButton.waiting }
                }
                background: Rectangle { radius: Theme.radius(6); color: dashboardButton.hovered ? Theme.l1 : "transparent" }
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
