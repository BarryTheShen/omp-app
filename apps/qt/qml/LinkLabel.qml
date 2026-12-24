import QtQuick
import QtQuick.Controls
import app.omp.desktop
import "threads.mjs" as T

// A thread's link as a line, as the web app's (`LinkLine`): a page opens in the browser; a chat opens in the window;
// another thread opens in Workbench; a commit and a release are named.
Label {
    id: label
    required property var link
    required property var bench
    readonly property bool opens: link.kind === "issue" || link.kind === "url" || link.kind === "chat" || link.kind === "thread"
    text: T.linkText(link)
    color: opens ? Theme.accentInk : Theme.t2
    font.pixelSize: Theme.px(12)
    font.family: link.kind === "commit" ? Theme.mono : Theme.sans
    font.underline: opens
    elide: Text.ElideRight
    HoverHandler { cursorShape: label.opens ? Qt.PointingHandCursor : Qt.ArrowCursor }
    TapHandler {
        enabled: label.opens
        onTapped: {
            if (label.link.kind === "chat") label.Window.window.openChat(label.link.threadId, "")
            else if (label.link.kind === "thread") label.bench.openThread(label.link.id)
            else Qt.openUrlExternally(label.link.url)
        }
    }
}
