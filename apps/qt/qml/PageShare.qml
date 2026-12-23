import QtQuick
import QtQuick.Layouts

// An HTML file of a folder as a page of its own on the paired devices (the web's `PageShare.tsx`): shared with a click, then
// opened in the browser by a one-time link. Nothing shows while the shares are not read, or where none can be made.
RowLayout {
    id: page
    required property var session
    property string folder: ""
    property string path: ""
    /** Why it could not be shared. */
    signal refused(string words)

    /** The shares as the Ports panel reads them (`session.shares`). */
    readonly property var list: {
        try {
            return JSON.parse(session.shares).list ?? null
        } catch (error) {
            return null
        }
    }
    readonly property var share: {
        const found = (list === null ? [] : list.shares || []).find((each) =>
            each.kind === "page" && each.folder === folder && each.path === path)
        return found === undefined ? null : found
    }
    /** Whether Share as a page waits for its answer; the share whose one-time link Open in browser waits for. */
    property bool asked: false
    property string linkFor: ""
    visible: list !== null && (share !== null || list.address !== null)
    spacing: 4
    onPathChanged: if (path !== "") session.readShares()
    Component.onCompleted: if (path !== "") session.readShares()

    Connections {
        target: page.session
        // A share that ended is read again: Share as a page shows once more.
        function onShareLinkMade(id, url, ended) {
            if (id !== page.linkFor) return
            page.linkFor = ""
            if (url !== "") Qt.openUrlExternally(url)
            else if (ended) page.session.readShares()
        }
        function onSharesSaidChanged() {
            if (!page.asked) return
            page.asked = false
            try {
                const said = JSON.parse(page.session.sharesSaid)
                if (said.failed === true) page.refused(said.text)
            } catch (error) {
                return
            }
        }
    }

    PanelButton {
        visible: page.share === null
        text: "Share as a page"
        tip: "Opens this page's folder to your paired devices"
        onClicked: {
            page.asked = true
            page.session.sharePage(page.folder, page.path)
        }
    }
    PanelButton {
        visible: page.share !== null
        text: "Open in browser"
        enabled: page.linkFor === ""
        onClicked: {
            page.linkFor = page.share.id
            page.session.makeShareLink(page.share.id)
        }
    }
}
