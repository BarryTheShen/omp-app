import QtQuick
import QtQuick.Controls
import app.omp.desktop
import "panekeep.mjs" as PaneKeep

// A pane after the window's first (#14): a chat view with a session of its own (`startPane`: its own link to the
// server, following this pane's chat only). The window's first pane is the window's own chat view and session. A pane
// that becomes the first lets its session go (the window's session opens its chat); one that stops being the first
// starts one and opens the chat the layout keeps for it.
Item {
    id: pane
    readonly property bool goesInParts: true // its end, by `TakeDown` (cpp/pace.cpp)
    required property string paneId
    required property bool first
    required property bool focused
    /** The frame holds more than one window: this one shows its header. */
    required property bool headed
    /** The chat list, for the header's title. */
    property var chats: []
    /** The side panel has the focus: no window's title is the bright one. */
    property bool sideFocused: false
    signal pressedIn()
    required property string threadId
    required property string sessionFile
    /** A file this pane shows instead of a chat (the file viewer's Open as tab); empty for a chat. */
    required property string fileFolder
    required property string filePath
    /** The dashboard instead of a chat (the web's dashboard pane). */
    required property bool dashboard
    signal dashboardMade(var view)
    signal dashboardGone(var view)
    required property string chatFolder
    /** The window's session: it keeps the layout. */
    required property var windowSession
    /** This pane's own session while it has one. */
    readonly property var paneSession: loader.item === null ? null : loader.item.session
    /** This pane's chat view while it shows a chat. */
    readonly property var view: loader.item === null || loader.item.view === undefined ? null : loader.item.view

    signal openThread(string id)
    signal hubWanted(string role)
    signal setupWanted(string text)
    signal panelWanted(string name)
    signal paletteWanted()
    signal keyUsed(string key)
    /** This pane's chat may want its name read from its file (`main.qml` nameIfUnknown), and the name read. */
    signal nameWanted(var chatSession)
    signal chatNamed(string threadId, string title)

    visible: !first

    PaneHeader {
        id: header
        visible: pane.headed && !(pane.view !== null && pane.view.empty)
        width: parent.width
        title: pane.dashboard ? "Dashboard" : pane.filePath !== "" ? pane.filePath.split("/").pop()
             : (pane.paneSession !== null ? ((pane.chats.find((chat) => chat.id === pane.paneSession.chatId) || {}).title || "New chat") : "New chat")
        active: pane.focused && !pane.sideFocused
        onPressed: if (!pane.focused) pane.windowSession.focusPane(pane.paneId)
        onCloseWanted: pane.windowSession.closePane(pane.paneId)
    }
    Loader {
        id: loader
        anchors.fill: parent
        anchors.topMargin: header.visible ? header.height : 0
        active: !pane.first
        sourceComponent: pane.dashboard ? dashboardContent : pane.filePath !== "" ? fileContent : chatContent
    }
    Component {
        id: dashboardContent
        Item {
            readonly property var session: null
            DashboardView {
                anchors.fill: parent
                appSession: pane.windowSession
                folder: pane.chatFolder
                onWorkbenchWanted: pane.panelWanted("workbench")
                Component.onCompleted: pane.dashboardMade(this)
                Component.onDestruction: pane.dashboardGone(this)
            }
        }
    }
    // A file in a pane of its own: a session of its own reads it into a viewer; Close closes the pane.
    Component {
        id: fileContent
        Item {
            readonly property alias session: fileSession
            Session {
                id: fileSession
                property bool opened: false
                Component.onCompleted: fileSession.startPane()
                onStateChanged: {
                    if (fileSession.state !== "connected" || fileSession.opened) return
                    fileSession.opened = true
                    fileSession.openFile(pane.fileFolder, pane.filePath)
                }
            }
            FileViewer {
                anchors.fill: parent
                session: fileSession
                tabbed: true
                onCloseTab: pane.windowSession.closePane(pane.paneId)
                onOpenThread: (id) => pane.openThread(id)
            }
        }
    }
    Component {
        id: chatContent
        Item {
            readonly property alias session: own
            readonly property alias view: chat
            Session {
                id: own
                property bool opened: false
                homePane: pane.paneId
                Component.onCompleted: own.startPane()
                // Its chat opens as soon as the server is known: what this computer kept of it shows at once, and the open
                // itself waits for the link (a start over a slow line showed nothing until it was up).
                onServerChanged: {
                    if (own.server === "" || own.opened) return
                    own.opened = true
                    // A blank pane is a blank window until New chat (the web's `BlankWindow`).
                    if (pane.threadId !== "") own.openChat(pane.threadId, pane.sessionFile)
                    else own.blankChat()
                }
                // The pane keeps its chat once the chat has something in it: a new chat has no file until its first
                // message, and is gone once this pane's session lets it go. It forgets one only while this session is
                // linked: a start while the server could not be reached forgot every such pane's chat (live test,
                // round 19), and a chat opened before the link was up was never kept at all.
                function keep() {
                    if (!own.opened) return
                    const wanted = own.fresh ? PaneKeep.keptChat(own.chatId, own.transcript) : own.chatId
                    // New chat asked for while the link was away left the window down as showing the chat before it, and a
                    // click on that one in the list then opened nothing.
                    // The layout has the chat already, and its file, which a new one's session is told later than its id.
                    if (wanted === null || (wanted === pane.threadId && (wanted === "" || pane.sessionFile !== "")) || (wanted === "" && !own.fresh && own.state !== "connected")) return
                    pane.windowSession.setPaneChat(pane.paneId, wanted, "")
                }
                onStateChanged: keep()
                onChatIdChanged: keep()
                onTranscriptChanged: {
                    keep()
                    pane.nameWanted(own)
                }
                onChatNamed: (threadId, title) => pane.chatNamed(threadId, title)
            }
            // New chat opens in the folder chosen in the list, in this window too: it opened in the one the app had started in.
            Connections {
                target: pane.windowSession
                function onFolderChanged() { if (pane.windowSession.folder !== "") own.chooseFolder(pane.windowSession.folder) }
            }
            ChatView {
                id: chat
                anchors.fill: parent
                session: own
                chatFolder: own.chatFolder || pane.chatFolder
                threadIds: pane.windowSession.threadIds
                closable: pane.headed
                onCloseWanted: pane.windowSession.closePane(pane.paneId)
                onOpenThread: (id) => pane.openThread(id)
                onHubWanted: (role) => pane.hubWanted(role)
                onSetupWanted: (text) => pane.setupWanted(text)
                onPanelWanted: (name) => pane.panelWanted(name)
                onPaletteWanted: pane.paletteWanted()
                onKeyUsed: (key) => pane.keyUsed(key)
            }
        }
    }
    // A press anywhere in the pane focuses it, and goes on to what was pressed.
    PressWatch {
        anchors.fill: parent
        onPressed: {
            pane.pressedIn()
            if (!pane.focused) pane.windowSession.focusPane(pane.paneId)
        }
    }
}
