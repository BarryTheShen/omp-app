import QtQuick
import QtQuick.Controls
import "threads.mjs" as T

// A thread's link as a line, as the web app's (`LinkLine`): a page opens in the browser; a chat opens in the window; a
// commit and a release are named.
Label {
    id: label
    required property var link
    required property var bench
    readonly property bool opens: link.kind === "issue" || link.kind === "url" || link.kind === "chat"
    text: T.linkText(link)
    color: opens ? Theme.accentInk : Theme.t2
    font.pixelSize: Theme.px(11)
    font.family: link.kind === "commit" ? Theme.mono : Theme.sans
    font.underline: opens
    elide: Text.ElideRight
    HoverHandler { cursorShape: label.opens ? Qt.PointingHandCursor : Qt.ArrowCursor }
    TapHandler {
        enabled: label.opens
        onTapped: {
            if (label.link.kind === "chat") label.bench.session.openChat(label.link.threadId, "")
            else Qt.openUrlExternally(label.link.url)
        }
    }
}
