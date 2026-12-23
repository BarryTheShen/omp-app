import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Dialogs
import "attach.mjs" as Attach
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
    /** Where the file opened from the tree shows: the window's one viewer comes here while the panel shows. */
    readonly property Item preview: previewPlace
    /** Mention in chat: `@path ` goes into the message box at its caret. */
    signal mention(string text)

    property bool showIgnored: false
    /** Listings by directory (`""` the folder itself). */
    property var listings: ({})
    property var expanded: []
    /** A name to find, per directory. */
    property var matches: ({})
    property string selected: ""
    property var git: ({})
    property string status: ""
    /** Undo of the last Delete: the trash id and the path it put back. */
    property string undoTrash: ""
    property string undoPath: ""
    /** The uploads going now (`{id, folder, name, path, sent, total}`), and the files still to go, one after another. Each
     *  keeps its folder: they go on while the panel shows another chat's. */
    property var uploads: []
    property var uploadQueue: []
    /** The downloads going now (`{id, folder, name, path, kind: "download", sent, total}`: `sent`, the bytes here so far). */
    property var downloads: []
    /** The session the transfers go over, the same until all are done: the panel's own changes with the window in use. */
    property QtObject transferSession: null
    onTransferSessionChanged: if (transferSession === null) endTransfers()
    /** What Undo is putting back: offered again when that fails. */
    property var restoring: null
    property string uploadInto: ""
    /** The naming dialog's errand: `{kind: "file"|"folder", directory}` or `{kind: "rename", path}`. */
    property var naming: null
    /** Moves asked, by where from: where to (the server answers only how a move ended). */
    property var moves: ({})
    /** The directory a drag is over (`""` the folder itself), or null. */
    property var dropTarget: null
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
    // Another window is in use: its session follows the folder, and the last one's only its own open file.
    property QtObject lastSession: null
    onSessionChanged: {
        if (lastSession !== null && lastSession !== session) lastSession.followFiles("")
        lastSession = session
        watchSoon.restart()
    }
    // Over a new link the server watches nothing yet, and what changed meanwhile was not told.
    function startAgain() {
        if (!shown || folder === "") return
        session.followFilesAgain()
        list("")
        for (const directory of expanded) list(directory)
        session.readGit(folder)
    }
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
    // Their folder may not be the one shown any more: only what is said and listed depends on that.
    Connections {
        target: panel.transferSession
        function onUploadSent(id, sent, total) {
            panel.uploads = panel.uploads.map((row) => row.id === id ? Object.assign({}, row, { sent: sent, total: total }) : row)
        }
        function onDownloadGot(id, got, total) {
            panel.downloads = panel.downloads.map((row) => row.id === id ? Object.assign({}, row, { sent: got, total: total }) : row)
        }
        function onFilesActed(action, folder, path, detail, code, message) {
            const its = (row) => row.folder === folder && row.path === path
            if (action === "download") {
                const row = panel.downloads.find(its)
                if (row === undefined) return
                panel.downloads = panel.downloads.filter((each) => each !== row)
                if (code === "cancelled") panel.say("Download of " + row.name + " cancelled")
                else if (code !== "" || message !== "") panel.say("Could not download " + row.name + ": " + message)
                else panel.say("Saved to " + detail)
                panel.settleTransfers()
            } else if (action === "upload") {
                const row = panel.uploads.find(its)
                if (row === undefined) return
                panel.uploads = panel.uploads.filter((each) => each !== row)
                // A cancelled upload says nothing; the others say why they failed.
                if (code === "conflict") panel.say(row.name + " appeared there meanwhile: not uploaded.")
                else if ((code !== "" || message !== "") && code !== "cancelled") panel.say("Could not upload " + row.name + ": " + message)
                if (folder === panel.folder) panel.list(F.parentOf(path))
                panel.nextUpload()
            }
        }
    }
    Connections {
        target: panel.session
        function onStateChanged() { if (panel.session.state === "connected") panel.startAgain() }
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
        // How a change asked here ended: the directories it touched are listed again, and a failure says why. A failure has
        // words and may have no code (a link lost on the way).
        function onFilesActed(action, folder, path, detail, code, message) {
            if (action !== "restore" && folder !== panel.folder) return
            const name = F.baseName(path)
            const failed = code !== "" || message !== ""
            if (action === "mkdir" || action === "newfile") {
                if (failed) {
                    panel.say(code === "conflict" ? name + " is already there." : "Could not make " + name + ": " + message)
                    return
                }
                const directory = F.parentOf(path)
                if (directory !== "") panel.toggle(directory, true)
                panel.list(directory)
                panel.selected = path
                if (action === "newfile") panel.session.openFile(panel.folder, path)
            } else if (action === "move") {
                const to = panel.moves[path]
                const next = Object.assign({}, panel.moves)
                delete next[path]
                panel.moves = next
                if (failed) {
                    panel.say(code === "conflict" ? F.baseName(to) + " is already there." : "Could not move " + name + ": " + message)
                    return
                }
                panel.list(F.parentOf(path))
                panel.list(F.parentOf(to))
                if (panel.open === path) panel.session.openFile(panel.folder, to)
                panel.selected = to
            } else if (action === "trash") {
                if (failed) {
                    panel.say("Could not delete " + name + ": " + message)
                    return
                }
                if (panel.open === path) panel.session.closeFile()
                panel.list(F.parentOf(path))
                panel.say("Deleted " + name)
                panel.undoTrash = detail
                panel.undoPath = path
            } else if (action === "restore") {
                const back = panel.restoring
                panel.restoring = null
                if (failed) {
                    panel.say("Could not put it back: " + message)
                    if (back !== null) {
                        panel.undoTrash = back.trash
                        panel.undoPath = back.path
                    }
                    return
                }
                panel.list(F.parentOf(detail))
                panel.say("Put " + F.baseName(detail) + " back")
            }
        }
    }

    /** A line in the status row; a new one takes Undo away. */
    function say(text) {
        status = text
        undoTrash = ""
    }
    function trash(path) {
        session.trashFile(folder, path)
    }
    function move(from, to) {
        if (from === to) return
        const next = Object.assign({}, moves)
        next[from] = to
        moves = next
        session.moveFile(folder, from, to)
    }
    property string downloadFolder: ""
    property string downloadPath: ""
    function download(path) {
        downloadFolder = folder
        downloadPath = path
        // The dialog opens with the name filled in (`selectedFile`; Qt 6 no longer takes `currentFile` for that).
        saveDialog.selectedFile = session.homeFolder() + "/" + encodeURIComponent(F.baseName(path))
        saveDialog.open()
    }
    function startNaming(next) {
        naming = next
        nameField.text = next.kind === "rename" ? F.baseName(next.path) : ""
        namingPopup.open()
    }
    function finishNaming() {
        const name = nameField.text.trim()
        const current = naming
        namingPopup.close()
        if (current === null || !F.nameAllowed(name)) return
        if (current.kind === "rename") move(current.path, F.childPath(F.parentOf(current.path), name))
        else if (current.kind === "folder") session.makeDirectory(folder, F.childPath(current.directory, name))
        else session.makeFile(folder, F.childPath(current.directory, name))
    }
    // Files to upload into `directory`, one after another, each asking Skip, Keep both or Replace when its name is
    // there already (as listed now); over 100 MB stays home.
    function upload(paths, directory) {
        const into = folder
        uploadQueue = uploadQueue.concat(paths.map((path) => ({ folder: into, path: path, directory: directory })))
        if (uploads.length === 0 && !collisionPopup.opened) nextUpload()
    }
    function settleTransfers() {
        if (uploads.length === 0 && uploadQueue.length === 0 && downloads.length === 0) transferSession = null
    }
    // Their window was closed: they went with it, and what is still to go takes the window in use.
    function endTransfers() {
        const lost = uploads.concat(downloads).map((row) => row.name)
        uploads = []
        downloads = []
        if (lost.length > 0) say("Stopped with its window: " + lost.join(", "))
        if (uploadQueue.length > 0) Qt.callLater(nextUpload)
    }
    function nextUpload() {
        while (uploadQueue.length > 0) {
            const next = uploadQueue[0]
            uploadQueue = uploadQueue.slice(1)
            const name = F.localName(next.path)
            const size = session.localSize(next.path)
            if (size > 100 * 1024 * 1024) {
                say(name + " is larger than 100 MB, so it was not uploaded.")
                continue
            }
            // Another chat's folder by now: its names are not known here, and one that is taken is refused, not replaced.
            const taken = next.folder === folder ? F.namesIn(listings, next.directory) : []
            if (taken.indexOf(name) >= 0) {
                collisionPopup.ask(next, name, taken)
                return
            }
            startUpload(next, name, false)
            return
        }
        settleTransfers()
    }
    function startUpload(next, name, overwrite) {
        const path = F.childPath(next.directory, name)
        if (transferSession === null) transferSession = session
        const id = transferSession.uploadFile(next.folder, path, next.path, overwrite)
        uploads = uploads.concat([{ id: id, folder: next.folder, name: name, path: path, sent: 0, total: Math.max(0, session.localSize(next.path)) }])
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
                indicator: CheckMark {
                    x: ignoredBox.leftPadding
                    anchors.verticalCenter: parent.verticalCenter
                    ticked: ignoredBox.checked
                    keyed: ignoredBox.visualFocus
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
            PanelButton {
                id: newFileButton
                tip: "New file"
                Accessible.name: "New file"
                leftPadding: 6
                rightPadding: 6
                contentItem: Icon {
                    shape: "file-plus"
                    size: 16
                    color: Theme.t1
                }
                onClicked: panel.startNaming({ kind: "file", directory: panel.selected === "" ? "" : F.parentOf(panel.selected) })
            }
            PanelButton {
                id: newFolderButton
                tip: "New folder"
                Accessible.name: "New folder"
                leftPadding: 6
                rightPadding: 6
                contentItem: Icon {
                    shape: "folder-plus"
                    size: 16
                    color: Theme.t1
                }
                onClicked: panel.startNaming({ kind: "folder", directory: panel.selected === "" ? "" : F.parentOf(panel.selected) })
            }
            PanelButton {
                id: uploadButton
                tip: "Upload"
                Accessible.name: "Upload"
                leftPadding: 6
                rightPadding: 6
                contentItem: Icon {
                    shape: "upload"
                    size: 16
                    color: Theme.t1
                }
                onClicked: {
                    panel.uploadInto = ""
                    uploadDialog.open()
                }
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        Label {
            visible: panel.listings[""] === undefined || (panel.tree.rows.length === 0 && panel.matches[""] === undefined)
            Layout.fillWidth: true
            Layout.margins: 12
            text: panel.listings[""] === undefined ? "Listing the folder…" : "This folder is empty."
            WaitProbe { name: "files: a folder"; screen: "files"; waiting: panel.listings[""] === undefined }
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
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.minimumHeight: 84
            clip: true
            focus: true
            activeFocusOnTab: true
            boundsBehavior: Flickable.StopAtBounds
            model: itemsModel
            ScrollBar.vertical: AppScrollBar {}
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
                } else if (event.key === Qt.Key_F2) {
                    if (row !== undefined) panel.startNaming({ kind: "rename", path: row.path })
                } else if (event.key === Qt.Key_Delete) {
                    if (row !== undefined) panel.trash(row.path)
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
            // A drag over the tree's empty part, or from outside: into the folder itself.
            DropArea {
                anchors.fill: parent
                z: -1
                keys: ["application/x-omp-app-file", "text/uri-list"]
                onEntered: panel.dropTarget = ""
                onExited: if (panel.dropTarget === "") panel.dropTarget = null
                onDropped: (drop) => panel.dropInto("", drop)
            }
        }

        // The uploads and downloads going now, each with its share done and Cancel.
        Repeater {
            model: panel.uploads.concat(panel.downloads)
            delegate: RowLayout {
                required property var modelData
                Layout.fillWidth: true
                Layout.leftMargin: 8
                Layout.rightMargin: 8
                spacing: 8
                Label { Layout.fillWidth: true; text: modelData.name; color: Theme.t2; font.pixelSize: Theme.px(12); elide: Text.ElideMiddle }
                Rectangle {
                    implicitWidth: 80
                    implicitHeight: 6
                    radius: 3
                    color: Theme.l2
                    Accessible.role: Accessible.ProgressBar
                    Accessible.name: (modelData.kind === "download" ? "Downloading " : "Uploading ") + modelData.name
                    Rectangle {
                        width: parent.width * (modelData.total > 0 ? modelData.sent / modelData.total : 0)
                        height: parent.height
                        radius: 3
                        color: Theme.accentInk
                    }
                }
                PanelButton {
                    text: "Cancel"
                    onClicked: panel.transferSession.cancelTransfer(modelData.id)
                }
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
                visible: panel.undoTrash !== ""
                text: "Undo"
                tip: "Put " + F.baseName(panel.undoPath) + " back"
                onClicked: {
                    panel.restoring = { trash: panel.undoTrash, path: panel.undoPath }
                    panel.session.restoreFile(panel.undoTrash)
                    panel.status = ""
                    panel.undoTrash = ""
                }
            }
            PanelButton {
                text: "OK"
                tip: "Dismiss"
                onClicked: {
                    panel.status = ""
                    panel.undoTrash = ""
                }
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
        Item {
            id: previewPlace
            visible: panel.open !== ""
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(panel.previewHeight, panel.height - 160)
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
            color: panel.dropTarget === info.path ? Theme.faded(Theme.accent, 0.15) : info.path === panel.selected ? Theme.l2 : rowHover.hovered ? Theme.l1 : "transparent"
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
            // Dragged onto a folder (or the tree's empty part), the row moves there; dragged out, the system gets its
            // path.
            DragHandler { id: rowDrag; target: null }
            Drag.active: rowDrag.active
            Drag.dragType: Drag.Automatic
            Drag.supportedActions: Qt.MoveAction
            Drag.mimeData: ({ "application/x-omp-app-file": info.path })
            DropArea {
                anchors.fill: parent
                enabled: rowBox.directory
                keys: ["application/x-omp-app-file", "text/uri-list"]
                onEntered: panel.dropTarget = rowBox.info.path
                onExited: if (panel.dropTarget === rowBox.info.path) panel.dropTarget = null
                onDropped: (drop) => panel.dropInto(rowBox.info.path, drop)
            }
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 8 + rowBox.info.depth * 14
                anchors.rightMargin: 6
                spacing: 4
                Item {
                    implicitWidth: 14
                    implicitHeight: 14
                    Icon {
                        anchors.centerIn: parent
                        visible: rowBox.directory
                        shape: "chevron-right"
                        size: 14
                        rotation: rowBox.expandedNow ? 90 : 0
                        color: Theme.t3
                    }
                }
                Icon {
                    shape: rowBox.info.entry.kind === "symlink" ? "link-2" : rowBox.directory ? "folder" : "file"
                    size: 14
                    color: Theme.t3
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
                    ToolTip.delay: Theme.tipDelay
                    ToolTip.text: "Changed in git"
                }
                ToolButton {
                    id: moreButton
                    /** The row's menu, made with its first opening, as a chat row's: a folder's rows come at once. */
                    property var menu: null
                    // Shown while the pointer is on the row or its menu is open (the web's opacity: it keeps its room).
                    opacity: rowHover.hovered || (menu !== null && menu.visible) || activeFocus ? 1 : 0
                    implicitWidth: 24
                    implicitHeight: 24
                    focusPolicy: Qt.NoFocus
                    Accessible.name: "More for " + rowBox.info.entry.name
                    contentItem: Item {
                        Icon { anchors.centerIn: parent; shape: "ellipsis"; size: 14; color: moreButton.hovered ? Theme.t1 : Theme.t3 }
                    }
                    background: Rectangle { radius: Theme.radius(4); color: moreButton.hovered ? Theme.l2 : "transparent" }
                    onClicked: {
                        if (menu === null) menu = rowMenuMaker.createObject(rowBox)
                        menu.popup(moreButton, 0, moreButton.height)
                    }
                }
            }
            Component {
                id: rowMenuMaker
                AppMenu {
                    id: rowMenu
                    autoWidth: false
                    width: 192
                    readonly property string here: F.directoryOf(rowBox.info)
                    // One list, so the entries keep the web's order (two Repeaters in a Menu put theirs out of order).
                    Repeater {
                        model: [
                            { text: "New file", act: () => panel.startNaming({ kind: "file", directory: rowMenu.here }) },
                            { text: "New folder", act: () => panel.startNaming({ kind: "folder", directory: rowMenu.here }) },
                            { text: "Rename", act: () => panel.startNaming({ kind: "rename", path: rowBox.info.path }) },
                            { text: "Delete", act: () => panel.trash(rowBox.info.path) },
                            { separator: true, text: "", act: () => {} },
                            { text: "Copy path", act: () => panel.copyText(rowBox.info.path) },
                            { text: "Mention in chat", off: panel.session.chatId === "", act: () => panel.mention("@" + rowBox.info.path + " ") },
                        ].concat(rowBox.directory ? [] : [{ text: "Download", act: () => panel.download(rowBox.info.path) }]).concat([
                            { text: "Upload here", act: () => { panel.uploadInto = rowMenu.here; uploadDialog.open() } },
                        ])
                        delegate: FileMenuItem {}
                    }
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

    // A row's menu entry, as an `AppMenuItem`: `{text, act, off}`; `{separator: true}` is the line between the groups.
    component FileMenuItem: MenuItem {
        id: entry
        required property var modelData
        readonly property bool line: modelData.separator === true
        text: modelData.text
        enabled: !line && modelData.off !== true
        onTriggered: modelData.act()
        leftPadding: line ? 0 : 6
        rightPadding: line ? 0 : 6
        topPadding: 4
        bottomPadding: 4
        contentItem: Item {
            implicitHeight: entry.line ? 1 : 16
            Rectangle { visible: entry.line; anchors.centerIn: parent; width: parent.width; height: 1; color: Theme.l2 }
            Label {
                visible: !entry.line
                anchors.fill: parent
                text: entry.text
                color: Theme.t1
                opacity: entry.enabled ? 1 : 0.5
                font.pixelSize: Theme.px(13)
                verticalAlignment: Text.AlignVCenter
            }
        }
        background: Rectangle {
            implicitWidth: 192
            implicitHeight: entry.line ? 9 : 26
            radius: Theme.radius(6)
            color: entry.highlighted && !entry.line ? Theme.l1 : "transparent"
        }
    }

    // A drop on a folder (or the tree's empty part): a row of the tree moves there; files from this computer upload.
    function dropInto(directory, drop) {
        dropTarget = null
        if (drop.formats.indexOf("application/x-omp-app-file") >= 0) {
            const moved = drop.getDataAsString("application/x-omp-app-file")
            if (moved !== "") move(moved, F.childPath(directory, F.baseName(moved)))
        } else if (drop.hasUrls) {
            const addresses = []
            for (let at = 0; at < drop.urls.length; at++) addresses.push(String(drop.urls[at]))
            upload(Attach.copiedPaths(addresses.join("\n"), ""), directory)
        }
        drop.accept(Qt.MoveAction)
    }
    // The clipboard, through a text field of its own (Qt Quick has no clipboard type).
    TextEdit { id: clipboard; visible: false }
    function copyText(text) {
        clipboard.text = text
        clipboard.selectAll()
        clipboard.copy()
        clipboard.text = ""
    }

    FileDialog {
        id: uploadDialog
        title: "Files to upload"
        fileMode: FileDialog.OpenFiles
        currentFolder: panel.session.homeFolder()
        onAccepted: {
            const addresses = []
            for (const address of selectedFiles) addresses.push(String(address))
            panel.upload(Attach.copiedPaths(addresses.join("\n"), ""), panel.uploadInto)
        }
    }
    FileDialog {
        id: saveDialog
        title: "Download"
        fileMode: FileDialog.SaveFile
        currentFolder: panel.session.homeFolder()
        onAccepted: {
            const local = Attach.copiedPaths(String(selectedFile), "")[0]
            if (local === undefined) return
            if (panel.transferSession === null) panel.transferSession = panel.session
            const id = panel.transferSession.downloadFile(panel.downloadFolder, panel.downloadPath, local)
            panel.downloads = panel.downloads.concat([{ id: id, folder: panel.downloadFolder, name: F.baseName(panel.downloadPath), path: panel.downloadPath, kind: "download", sent: 0, total: 0 }])
        }
    }

    // New file, New folder and Rename: a name, in a folder; Enter makes it.
    Popup {
        id: namingPopup
        readonly property var words: panel.naming === null ? ({ title: "", where: "", button: "" }) : F.namingWords(panel.naming)
        modal: true
        focus: true
        anchors.centerIn: Overlay.overlay
        width: 360
        padding: 20
        background: PopSurface {}
        Overlay.modal: Scrim {}
        onOpened: nameField.forceActiveFocus()
        onClosed: treeView.forceActiveFocus()
        contentItem: ColumnLayout {
            spacing: 10
            DialogTitle { Layout.fillWidth: true; text: namingPopup.words.title }
            Label { text: namingPopup.words.where; color: Theme.t2; font.pixelSize: Theme.px(13) }
            TextField {
                id: nameField
                Layout.fillWidth: true
                Accessible.name: "Name"
                color: Theme.t1
                font.pixelSize: Theme.px(13)
                background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: nameField.activeFocus ? Theme.accent : Theme.l3 }
                onAccepted: if (F.nameAllowed(text)) panel.finishNaming()
            }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                PanelButton {
                    text: "Cancel"
                    outlined: true
                    onClicked: namingPopup.close()
                }
                PanelButton {
                    text: namingPopup.words.button
                    primary: true
                    enabled: F.nameAllowed(nameField.text)
                    onClicked: panel.finishNaming()
                }
            }
        }
    }

    // An upload whose name is in its folder already: Skip, Keep both (a free `name (n)`), or Replace.
    Popup {
        id: collisionPopup
        property var next: null
        property string name: ""
        property var taken: []
        function ask(file, wanted, names) {
            next = file
            name = wanted
            taken = names
            open()
        }
        function choose(choice) {
            const file = next
            // Taken before closing: put away without a choice is a Skip, and this one has its choice.
            next = null
            close()
            if (choice === "keep") panel.startUpload(file, F.keepBothName(name, taken), false)
            else if (choice === "replace") panel.startUpload(file, name, true)
            else panel.nextUpload()
        }
        modal: true
        focus: true
        closePolicy: Popup.CloseOnEscape
        anchors.centerIn: Overlay.overlay
        width: 380
        padding: 20
        background: PopSurface {}
        Overlay.modal: Scrim {}
        // Put away without a choice (Esc): Skip, as the web's dialog does.
        onClosed: if (next !== null) {
            next = null
            panel.nextUpload()
        }
        contentItem: ColumnLayout {
            spacing: 10
            DialogTitle { Layout.fillWidth: true; text: collisionPopup.name + " is already there" }
            Label {
                text: "In " + (collisionPopup.next === null || collisionPopup.next.directory === "" ? "the folder" : collisionPopup.next.directory) + "."
                color: Theme.t2
                font.pixelSize: Theme.px(13)
            }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                PanelButton { text: "Skip"; onClicked: collisionPopup.choose("skip") }
                PanelButton { text: "Keep both"; onClicked: collisionPopup.choose("keep") }
                PanelButton { text: "Replace"; danger: true; onClicked: collisionPopup.choose("replace") }
            }
        }
    }
}
