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
    required property string paneId
    required property bool first
    required property bool focused
    required property bool framed
    required property string threadId
    required property string sessionFile
    /** A file this pane shows instead of a chat (the file viewer's Open as tab); empty for a chat. */
    required property string fileFolder
    required property string filePath
    required property string chatFolder
    /** The window's session: it keeps the layout. */
    required property var windowSession
    /** This pane's own session while it has one. */
    readonly property var paneSession: loader.item === null ? null : loader.item.session

    signal openThread(string id)
    signal hubWanted(string role)
    signal panelWanted(string name)

    visible: !first

    Loader {
        id: loader
        anchors.fill: parent
        anchors.margins: pane.framed ? 2 : 0
        active: !pane.first
        sourceComponent: pane.filePath !== "" ? fileContent : chatContent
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
            Session {
                id: own
                property bool opened: false
                Component.onCompleted: own.startPane()
                onStateChanged: {
                    if (own.state !== "connected" || own.opened) return
                    own.opened = true
                    // A blank pane starts a new chat, as New chat does, so its box names the model it will use.
                    if (pane.threadId !== "") own.openChat(pane.threadId, pane.sessionFile)
                    else own.newChat()
                }
                // The pane keeps its chat once the chat has something in it: a new chat has no file until its first
                // message, and is gone once this pane's session lets it go.
                function keep() {
                    const wanted = PaneKeep.keptChat(own.chatId, own.transcript)
                    if (wanted !== null && wanted !== pane.threadId) pane.windowSession.setPaneChat(pane.paneId, wanted, "")
                }
                onChatIdChanged: keep()
                onTranscriptChanged: keep()
            }
            ChatView {
                anchors.fill: parent
                session: own
                chatFolder: pane.chatFolder
                onOpenThread: (id) => pane.openThread(id)
                onHubWanted: (role) => pane.hubWanted(role)
                onPanelWanted: (name) => pane.panelWanted(name)
            }
        }
    }
    // The focused pane's ring, drawn over its edge.
    Rectangle {
        anchors.fill: parent
        visible: pane.framed && pane.focused
        color: "transparent"
        radius: Theme.radius(10)
        border.color: Theme.accent
        border.width: 1
    }
    // A press anywhere in the pane focuses it, and goes on to what was pressed.
    MouseArea {
        anchors.fill: parent
        propagateComposedEvents: true
        onPressed: (mouse) => {
            if (!pane.focused) pane.windowSession.focusPane(pane.paneId)
            mouse.accepted = false
        }
    }
}
