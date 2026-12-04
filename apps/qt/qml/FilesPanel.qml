import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "filetree.mjs" as F

// Files, as the web's (`panels/files/FilesPanel.tsx`): the chat folder's files as a tree, a preview below it. Listed
// over the app's connection, directory by directory as they open (the ones open last time open again, kept on this
// computer); git's badges; a folder cut short at 5,000 entries, or found in by name, has a note with a box to find in
// it. The server watches the folder, the open directories and the open file; a change re-lists its directory. Keys:
// arrows, Right/Left open and close, Enter opens, typing jumps to a name.
Item {
    id: panel
    required property var session
    /** The chat folder whose files show. */
    property string folder: ""
    /** Whether the panel shows: it lists, watches and follows only then. */
    property bool shown: false
    /** Viewer pieces passed through to the preview. */
    property var knownIds: null
    signal openThread(string id)
    signal said(string text)

    property bool showIgnored: false
    /** Listings by directory (`""` the folder itself). */
    property var listings: ({})
    property var expanded: []
    /** A name to find, per directory. */
    property var matches: ({})
    property string selected: ""
    property var git: ({})
    property string status: ""
    property real previewHeight: 320
    property var pending: ({})
    property string typed: ""
    property real typedAt: 0

    readonly property var tree: F.treeOf(listings, expanded, matches)
    readonly property var viewed: {
        try {
            return session.viewedFile === "" ? null : JSON.parse(session.viewedFile)
        } catch (error) {
            return null
        }
    }
    /** The file open in the preview: one of this folder's. */
    readonly property string open: viewed !== null && viewed.folder === folder ? viewed.path : ""

    // The tree's rows and notes, kept by key: a row stays (with its place in the scroll) while others come and go, and
    // a note's box keeps the keys while its folder is listed anew.
    ListModel { id: itemsModel }
    onTreeChanged: {
        const items = F.itemsOf(tree)
        for (let at = 0; at < items.length; at++) {
            const want = items[at]
            const key = want.kind === "row" ? "r:" + want.path : "n:" + want.directory
            const json = JSON.stringify(want)
            if (at < itemsModel.count && itemsModel.get(at).key === key) {
                if (itemsModel.get(at).json !== json) itemsModel.set(at, { key: key, json: json })
                continue
            }
            let found = -1
            for (let later = at + 1; later < itemsModel.count; later++) {
                if (itemsModel.get(later).key === key) {
                    found = later
                    break
                }
            }
            if (found >= 0) {
                itemsModel.remove(at, found - at)
                if (itemsModel.get(at).json !== json) itemsModel.set(at, { key: key, json: json })
            } else {
                itemsModel.insert(at, { key: key, json: json })
            }
        }
        if (itemsModel.count > items.length) itemsModel.remove(items.length, itemsModel.count - items.length)
    }

    function list(directory) {
        session.listFiles(folder, directory, showIgnored, matches[directory] === undefined ? "" : matches[directory])
    }
    function isOpen(path) {
        return expanded.indexOf(path) >= 0
    }
    function setExpanded(next) {
        expanded = next
        session.keepExpanded(folder, JSON.stringify(next))
        watchSoon.restart()
    }
    // A folder (or Show ignored) starts over: the directories open last time open again.
    function start() {
        listings = ({})
        matches = ({})
        selected = ""
        status = ""
        git = ({})
        if (!shown || folder === "") return
        const kept = JSON.parse(session.keptExpanded(folder))
        expanded = kept
        list("")
        for (let at = 0; at < kept.length; at++) list(kept[at])
        session.readGit(folder)
        session.followFiles(folder)
        watchSoon.restart()
    }
    onFolderChanged: start()
    onShowIgnoredChanged: start()
    onShownChanged: {
        if (shown) {
            start()
        } else if (folder !== "") {
            session.watchFiles(folder, "[]")
            session.followFiles("")
        }
    }
    onOpenChanged: watchSoon.restart()
    Component.onCompleted: {
        const kept = session.keptPreviewHeight()
        if (kept > 0) previewHeight = kept
    }

    // The server watches the folder, the expanded directories and the open file (asked a moment after the last change).
    Timer {
        id: watchSoon
        interval: 100
        onTriggered: {
            if (!panel.shown || panel.folder === "") return
            const paths = F.watchedPaths(panel.expanded, panel.open === "" ? null : panel.open)
            panel.session.watchFiles(panel.folder, JSON.stringify(paths))
        }
    }
    // A change on disk re-lists its directory (a burst of changes once) and git's badges.
    Timer {
        id: relistSoon
        interval: 150
        onTriggered: {
            for (const directory in panel.pending) panel.list(directory)
            panel.pending = ({})
            panel.session.readGit(panel.folder)
        }
    }
    Connections {
        target: panel.session
        function onFilesListed(folder, path, matching, result, code, message) {
            if (folder !== panel.folder) return
            // Asked again with another name to find since: the newer answer is the one to show.
            if ((panel.matches[path] === undefined ? "" : panel.matches[path]) !== matching) return
            if (result !== "") {
                const next = Object.assign({}, panel.listings)
                next[path] = JSON.parse(result)
                panel.listings = next
            } else if (code === "not_found" && path !== "") {
                const next = Object.assign({}, panel.listings)
                delete next[path]
                panel.listings = next
                panel.setExpanded(panel.expanded.filter((each) => each !== path))
            } else {
                panel.status = "Could not list " + (path === "" ? "the folder" : path) + ": " + message
            }
        }
        function onGitRead(folder, state) {
            if (folder === panel.folder) panel.git = state === "" ? ({}) : F.gitMarks(JSON.parse(state), folder)
        }
        function onFileChanged(folder, path, change) {
            if (folder !== panel.folder) return
            const directory = F.parentOf(path)
            if (directory !== "" && !panel.isOpen(directory)) return
            const next = Object.assign({}, panel.pending)
            next[directory] = true
            panel.pending = next
            relistSoon.restart()
        }
    }

    function toggle(path, to) {
        const opening = to === undefined ? !isOpen(path) : to
        const others = expanded.filter((each) => each !== path)
        setExpanded(opening ? others.concat([path]) : others)
        if (opening) list(path)
    }
    function activate(row) {
        selected = row.path
        if (F.isDirectory(row.entry)) toggle(row.path)
        else session.openFile(folder, row.path)
    }
    /** Lists `directory` again with only the names holding `text`; an empty `text` lists it whole again. */
    function findIn(directory, text) {
        const match = text.trim()
        const next = Object.assign({}, matches)
        if (match === "") delete next[directory]
        else next[directory] = match
        matches = next
        list(directory)
    }
    function rowIndex(path) {
        for (let at = 0; at < tree.rows.length; at++) if (tree.rows[at].path === path) return at
        return -1
    }
    function go(to) {
        const rows = tree.rows
        if (rows.length === 0) return
        const at = Math.max(0, Math.min(rows.length - 1, to))
        selected = rows[at].path
        for (let n = 0; n < itemsModel.count; n++) {
            if (itemsModel.get(n).key === "r:" + selected) {
                treeView.positionViewAtIndex(n, ListView.Contain)
                break
            }
        }
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.topMargin: 4
            Layout.bottomMargin: 4
            // The web's small checkbox: a rounded square in the theme's lines, filled with the accent and a tick when on.
            CheckBox {
                id: ignoredBox
                text: "Show ignored"
                checked: panel.showIgnored
                focusPolicy: Qt.TabFocus
                onToggled: panel.showIgnored = checked
                indicator: Rectangle {
                    x: ignoredBox.leftPadding
                    anchors.verticalCenter: parent.verticalCenter
                    implicitWidth: 14
                    implicitHeight: 14
                    radius: Theme.radius(4)
                    color: ignoredBox.checked ? Theme.accentFill : "transparent"
                    border.color: ignoredBox.checked ? Theme.accentFill : Theme.l3
                    Label {
                        anchors.centerIn: parent
                        visible: ignoredBox.checked
                        text: "✓"
                        color: "#ffffff"
                        font.pixelSize: 10
                    }
                }
                contentItem: Label {
                    leftPadding: ignoredBox.indicator.width + 6
                    text: ignoredBox.text
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    verticalAlignment: Text.AlignVCenter
                }
            }
            Item { Layout.fillWidth: true }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        Label {
            visible: panel.listings[""] === undefined || (panel.tree.rows.length === 0 && panel.matches[""] === undefined)
            Layout.fillWidth: true
            Layout.margins: 12
            text: panel.listings[""] === undefined ? "Listing the folder…" : "This folder is empty."
            color: Theme.t3
            font.pixelSize: Theme.px(13)
        }
        // A find in the folder itself that found nothing: its note in the empty folder's place.
        Loader {
            active: panel.listings[""] !== undefined && panel.tree.rows.length === 0 && panel.matches[""] !== undefined
            visible: active
            Layout.fillWidth: true
            sourceComponent: Component {
                FolderNote {
                    info: ({ directory: "", depth: 0, listing: panel.listings[""], match: panel.matches[""] })
                }
            }
        }

        ListView {
            id: treeView
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.minimumHeight: 84
            clip: true
            focus: true
            activeFocusOnTab: true
            boundsBehavior: Flickable.StopAtBounds
            model: itemsModel
            ScrollBar.vertical: ScrollBar {}
            Accessible.role: Accessible.Tree
            Accessible.name: "Files"
            delegate: Loader {
                id: itemLoader
                required property string key
                required property string json
                readonly property var info: JSON.parse(json)
                width: ListView.view.width
                sourceComponent: key.charAt(0) === "r" ? fileRow : folderNote
                onLoaded: item.info = Qt.binding(() => itemLoader.info)
            }
            Keys.onPressed: (event) => {
                const rows = panel.tree.rows
                const index = panel.rowIndex(panel.selected)
                const row = rows[index]
                if (event.key === Qt.Key_Down) panel.go(index + 1)
                else if (event.key === Qt.Key_Up) panel.go(index < 0 ? 0 : index - 1)
                else if (event.key === Qt.Key_Right) {
                    if (row !== undefined && F.isDirectory(row.entry)) panel.toggle(row.path, true)
                } else if (event.key === Qt.Key_Left) {
                    if (row !== undefined && F.isDirectory(row.entry) && panel.isOpen(row.path)) panel.toggle(row.path, false)
                    else if (row !== undefined) panel.go(F.parentRow(rows, index))
                } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
                    if (row !== undefined) panel.activate(row)
                } else if (event.text.length === 1 && event.text.trim() !== ""
                           && !(event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))) {
                    const now = Date.now()
                    panel.typed = now - panel.typedAt < 700 ? panel.typed + event.text.toLowerCase() : event.text.toLowerCase()
                    panel.typedAt = now
                    const found = F.typeAhead(rows, index, panel.typed)
                    if (found >= 0) panel.go(found)
                } else {
                    return
                }
                event.accepted = true
            }
        }

        Rectangle { visible: panel.status !== ""; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        RowLayout {
            visible: panel.status !== ""
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Label {
                Layout.fillWidth: true
                text: panel.status
                color: Theme.t2
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            PanelButton {
                text: "OK"
                tip: "Dismiss"
                onClicked: panel.status = ""
            }
        }

        // The preview: the file opened from the tree, its height dragged at the line over it (kept on this computer).
        Rectangle {
            visible: panel.open !== ""
            Layout.fillWidth: true
            implicitHeight: 6
            color: separatorArea.containsMouse || separatorArea.pressed ? Theme.l2 : "transparent"
            Accessible.role: Accessible.Separator
            Accessible.name: "Resize the preview"
            Rectangle { anchors.centerIn: parent; width: parent.width; height: 1; color: Theme.l2 }
            MouseArea {
                id: separatorArea
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.SizeVerCursor
                property real startY: 0
                property real startHeight: 0
                onPressed: (mouse) => {
                    startY = mapToItem(panel, 0, mouse.y).y
                    startHeight = panel.previewHeight
                }
                onPositionChanged: (mouse) => {
                    if (!pressed) return
                    const y = mapToItem(panel, 0, mouse.y).y
                    panel.previewHeight = Math.max(120, Math.min(panel.height - 160, startHeight + startY - y))
                }
                onReleased: panel.session.keepPreviewHeight(Math.round(panel.previewHeight))
            }
        }
        FileViewer {
            visible: panel.open !== ""
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(panel.previewHeight, panel.height - 160)
            session: panel.session
            knownIds: panel.knownIds
            onOpenThread: (id) => panel.openThread(id)
            onSaid: (text) => panel.said(text)
        }
    }

    Component {
        id: fileRow
        Rectangle {
            id: rowBox
            property var info: ({ path: "", entry: { name: "", kind: "file", ignored: false }, depth: 0 })
            readonly property bool directory: F.isDirectory(info.entry)
            readonly property bool expandedNow: directory && panel.isOpen(info.path)
            readonly property string badge: panel.git[info.path] === undefined ? "" : panel.git[info.path]
            implicitHeight: 28
            color: info.path === panel.selected ? Theme.l2 : rowHover.hovered ? Theme.l1 : "transparent"
            opacity: info.entry.ignored ? 0.6 : 1
            Accessible.role: Accessible.TreeItem
            Accessible.name: info.entry.name
            Accessible.selected: info.path === panel.selected
            Accessible.description: directory ? (expandedNow ? "expanded" : "collapsed") : ""
            HoverHandler { id: rowHover }
            TapHandler {
                onTapped: {
                    treeView.forceActiveFocus()
                    panel.activate(rowBox.info)
                }
            }
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8 + rowBox.info.depth * 14
                anchors.rightMargin: 6
                spacing: 4
                Label {
                    Layout.preferredWidth: 12
                    text: rowBox.directory ? (rowBox.expandedNow ? "▾" : "▸") : ""
                    color: Theme.t3
                    font.pixelSize: Theme.px(11)
                }
                Label {
                    Layout.preferredWidth: 14
                    text: rowBox.info.entry.kind === "symlink" ? "↪" : rowBox.directory ? "▤" : "·"
                    color: Theme.t3
                    font.pixelSize: Theme.px(11)
                    horizontalAlignment: Text.AlignHCenter
                }
                Label {
                    Layout.fillWidth: true
                    text: rowBox.info.entry.name
                    color: rowBox.info.path === panel.selected || rowBox.info.path === panel.open || rowHover.hovered ? Theme.t1 : Theme.t2
                    font.pixelSize: Theme.px(13)
                    font.weight: rowBox.info.path === panel.open ? Font.Medium : Font.Normal
                    elide: Text.ElideRight
                }
                Label {
                    visible: rowBox.badge !== ""
                    text: rowBox.badge
                    color: Theme.warn
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(11)
                    HoverHandler { id: badgeHover }
                    ToolTip.visible: badgeHover.hovered
                    ToolTip.text: "Changed in git"
                }
            }
        }
    }
    Component {
        id: folderNote
        FolderNote {}
    }
    // The line under a folder cut short at 5,000 entries, or found in by name: how many entries are listed of how many,
    // and a box that lists the folder again with only the names holding what is typed (a quarter second after typing).
    component FolderNote: ColumnLayout {
        id: noteBox
        property var info: ({ directory: "", depth: 0, listing: { entries: [], total: 0, truncated: false }, match: undefined })
        spacing: 4
        Item { implicitHeight: 4 }
        Label {
            Layout.fillWidth: true
            Layout.leftMargin: 8 + noteBox.info.depth * 14 + 18
            Layout.rightMargin: 8
            text: F.noteWords(noteBox.info)
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
        TextField {
            id: findBox
            Layout.fillWidth: true
            Layout.leftMargin: 8 + noteBox.info.depth * 14 + 18
            Layout.rightMargin: 8
            implicitHeight: 28
            placeholderText: F.findLabel(noteBox.info)
            Accessible.name: F.findLabel(noteBox.info)
            text: noteBox.info.match === undefined ? "" : noteBox.info.match
            color: Theme.t1
            font.pixelSize: Theme.px(12)
            background: Rectangle { radius: Theme.radius(6); color: Theme.panel; border.color: findBox.activeFocus ? Theme.accent : Theme.l3 }
            Timer {
                id: findSoon
                interval: 250
                onTriggered: panel.findIn(noteBox.info.directory, findBox.text)
            }
            onTextEdited: findSoon.restart()
            // After the box's own handling: Esc empties it, and no other key reaches the tree (Tab still moves on).
            Keys.priority: Keys.AfterItem
            Keys.onPressed: (event) => {
                if (event.key === Qt.Key_Escape) {
                    findBox.text = ""
                    findSoon.restart()
                }
                if (event.key !== Qt.Key_Tab && event.key !== Qt.Key_Backtab) event.accepted = true
            }
        }
        Item { implicitHeight: 4 }
    }
}
