import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Dialogs
import org.kde.syntaxhighlighting
import "segments.mjs" as Seg
import "attach.mjs" as Attach
import "tools.mjs" as Tools
import "merge.mjs" as Merge

// The open file (#8, #10), as the web's viewer (`panels/files/FileViewer.tsx`): its name and place, then a Markdown file
// rendered or as source, text in the theme's code colours, a picture fitted or at 100%, or for any other file the words
// that it cannot be shown here. Text is edited and saved against the hash it was opened with: a conflict stops and asks
// (Discard mine, Save as copy, Overwrite, Compare); a change on disk reloads an unedited file in place and puts a banner
// over an edited one; unsaved edits are kept on this computer and come back. Open with the system's app saves it here
// and opens it there; Close puts the viewer away.
Rectangle {
    id: viewer
    required property var session
    /** Workbench's thread ids, which become links in a Markdown file. */
    property var knownIds: null
    signal openThread(string id)
    signal said(string text)
    /** Offers Open as tab (#14 P6): the side panel's viewer does; a viewer in a pane of its own does not. */
    property bool tabbable: false
    /** Shown in a pane of its own: Close closes the pane. */
    property bool tabbed: false
    signal openAsTab(string folder, string path)
    signal closeTab()
    color: "transparent"

    readonly property var file: {
        try {
            return session.viewedFile === "" ? null : JSON.parse(session.viewedFile)
        } catch (error) {
            return null
        }
    }
    readonly property bool ready: file !== null && file.state === "shown"
    readonly property string kind: ready ? file.viewer : ""
    readonly property bool textual: kind === "text" || kind === "markdown" || kind === "html"
    readonly property bool editable: ready && file.editable === true
    readonly property bool showsSource: kind === "text" || kind === "html" || (kind === "markdown" && !rendered)
    /** The shares as the Ports panel reads them (`session.shares`), for an HTML file's page. */
    readonly property var sharesList: {
        try {
            const read = JSON.parse(session.shares)
            return read.list ?? null
        } catch (error) {
            return null
        }
    }
    /** This HTML file's page share (`PageShare.tsx`), null while it is not shared. */
    readonly property var pageShare: {
        if (kind !== "html" || sharesList === null) return null
        const found = (sharesList.shares || []).find((share) =>
            share.kind === "page" && share.folder === file.folder && share.path === file.path)
        return found === undefined ? null : found
    }
    /** The share whose one-time link Open in browser waits for; whether Share as a page waits for its answer. */
    property string linkFor: ""
    property bool pageAsked: false
    readonly property string place: file === null ? "" : file.folder + "\u0000" + file.path
    readonly property var colours: ({
        "keyword": Theme.c["syn-keyword"], "string": Theme.c["syn-string"], "number": Theme.c["syn-number"],
        "comment": Theme.c["syn-comment"], "function": Theme.c["syn-function"], "type": Theme.c["syn-type"],
        "property": Theme.c["syn-property"], "variable": Theme.c["syn-variable"], "operator": Theme.c["syn-operator"]
    })

    /** The text in the editor, and the text and hash on disk it was opened from or last saved as. */
    property string mine: ""
    property string baseText: ""
    property string baseHash: ""
    property bool editing: false
    property bool rendered: true
    property bool wrap: true
    property bool fit: true
    /** Over the file: "changed" (on disk, while edited), "deleted" (on disk), "restored" (unsaved edits back), or "". */
    property string banner: ""
    property string status: ""
    property bool busy: false
    /** The save under way: "save" or "merged" (Compare's), "" for none; `sent` its text. */
    property string saving: ""
    property string sent: ""
    /** The file shown last, so a reload of the same file keeps the editor's state. */
    property string loadedPlace: ""
    /** The file in the editor (`{folder, path, name}`), until another one or none takes its place. */
    property var held: null
    /** The file whose unsaved edits were put away as another one opened over them. */
    property string putAway: ""
    /** The file to come is being read. One that shows without that is another window's, read long ago. */
    property bool read: false
    /** The download under way: its folder and path. */
    property string downloading: ""
    /** A reload after a change on disk says "Updated" once read. */
    property bool updatedOnLoad: false
    /** What is kept on this computer: the text last kept, and whether anything may be kept. */
    property string keptText: ""
    property bool keptAny: false
    readonly property bool dirty: ready && textual && mine !== baseText
    readonly property var sourceLineStarts: {
        const starts = [0]
        for (let at = mine.indexOf("\n"); at !== -1; at = mine.indexOf("\n", at + 1)) starts.push(at + 1)
        return starts
    }
    readonly property int sourceLineCount: sourceLineStarts.length
    readonly property var sourceRuns: {
        if (file === null) return null
        const runs = file.runs ?? null
        if (typeof runs !== "string") return runs
        try {
            return runs === "" ? null : JSON.parse(runs)
        } catch (error) {
            return null
        }
    }
    readonly property var sourceRunStarts: {
        if (!Array.isArray(sourceRuns)) return []
        const starts = []
        let offset = 0
        for (const run of sourceRuns) {
            starts.push(offset)
            offset += run[1].length
        }
        return starts
    }
    readonly property real sourceUnwrappedWidth: {
        if (wrap) return 0
        let longest = 0
        for (let index = 0; index < sourceLineCount; index++) {
            const start = sourceLineStarts[index]
            let end = index + 1 < sourceLineCount ? sourceLineStarts[index + 1] - 1 : mine.length
            if (end > start && mine.charAt(end - 1) === "\r") end--
            longest = Math.max(longest, end - start)
        }
        return (longest + String(sourceLineCount).length) * sourceTextMetrics.advanceWidth + 18
    }

    TextMetrics {
        id: sourceTextMetrics
        font.family: Theme.mono
        font.pixelSize: Theme.px(13)
        text: "M"
    }

    function sourceLineAt(index) {
        const start = sourceLineStarts[index]
        let end = index + 1 < sourceLineCount ? sourceLineStarts[index + 1] - 1 : mine.length
        if (end > start && mine.charAt(end - 1) === "\r") end--
        return mine.slice(start, end)
    }
    function sourceLineHtml(index) {
        const start = sourceLineStarts[index]
        const end = start + sourceLineAt(index).length
        const text = mine.slice(start, end)
        if (!Array.isArray(sourceRuns)) return Seg.codeHtml(null, text, colours)
        let low = 0
        let high = sourceRuns.length
        while (low < high) {
            const middle = Math.floor((low + high) / 2)
            if (sourceRunStarts[middle] + sourceRuns[middle][1].length <= start) low = middle + 1
            else high = middle
        }
        const parts = []
        for (let at = low; at < sourceRuns.length && sourceRunStarts[at] < end; at++) {
            const offset = sourceRunStarts[at]
            const run = sourceRuns[at]
            const from = Math.max(0, start - offset)
            const to = Math.min(run[1].length, end - offset)
            if (to > from) parts.push([run[0], run[1].slice(from, to)])
        }
        return Seg.codeHtml(parts, text, colours)
    }
    readonly property string sourceLineNumbers: {
        let rows = ""
        for (let number = 1; number <= sourceLineCount; number++)
            rows += (number === 1 ? "" : "\n") + number
        return rows
    }

    function setMine(text) {
        editor.text = text
        mine = text
    }

    // A file read: a new one starts fresh; unsaved edits kept from last time come back over it. Read from `file` itself:
    // the bindings made from it (`ready`, `textual`, `place`) are not up to date yet while this runs.
    onFileChanged: {
        const shown = file
        const at = shown === null ? "" : shown.folder + "\u0000" + shown.path
        // Closed, or opened anew (read from the start, not reloaded in place): the next file shown starts fresh. The edits
        // typed since the last keep are kept now, whatever opened over them (the tree, a link, another window's file).
        if (shown === null || shown.state === "reading" || at !== loadedPlace) {
            if (held !== null && mine !== baseText) {
                if (mine !== keptText && session !== null) session.keepUnsaved(held.folder, held.path, mine, baseHash)
                if (shown !== null && at !== loadedPlace) putAway = held.name
            }
            held = null
            loadedPlace = ""
        }
        if (shown !== null && shown.state === "reading") read = true
        if (shown === null || shown.state !== "shown") return
        const stale = !read && at !== loadedPlace && shown.editable === true
        read = false
        if (at !== loadedPlace) {
            editing = false
            rendered = true
            status = putAway === "" ? "" : "Your unsaved edits to " + putAway + " are kept: they come back when you open it."
            putAway = ""
            busy = false
            saving = ""
        }
        loadedPlace = at
        if (shown.viewer === "html") session.readShares()
        if ((shown.viewer !== "text" && shown.viewer !== "markdown" && shown.viewer !== "html") || typeof shown.text !== "string") return
        const kept = shown.unsaved ?? null
        const restore = kept !== null && shown.editable === true
        held = { folder: shown.folder, path: shown.path, name: shown.name }
        baseText = shown.text
        baseHash = restore ? (kept.hash ?? "") : (shown.hash ?? "")
        setMine(restore ? kept.text : shown.text)
        banner = restore ? "restored" : ""
        if (restore) editing = true
        // Whatever was kept: the next tick keeps it again or forgets it.
        keptAny = true
        keptText = ""
        // Another window's file as it was read back then: edits kept since are not in it, so it is read again with them.
        if (stale) {
            keptAny = false
            session.reloadFile(false)
        }
        if (updatedOnLoad) {
            updatedOnLoad = false
            status = "Updated"
        }
    }

    function keepNow() {
        if (!ready || !textual) return
        if (dirty) {
            if (mine !== keptText) {
                session.keepUnsaved(file.folder, file.path, mine, baseHash)
                keptText = mine
                keptAny = true
            }
        } else if (keptAny) {
            forget()
        }
    }
    function forget() {
        if (file !== null) session.forgetUnsaved(file.folder, file.path)
        keptAny = false
        keptText = ""
    }
    // Unsaved edits are kept every 2 seconds, and forgotten once saved or dropped.
    Timer {
        interval: 2000
        repeat: true
        running: viewer.ready && viewer.textual
        onTriggered: viewer.keepNow()
    }

    /** Closes the file (its tab, or the panel's viewer), keeping unsaved edits first: the 2-second keep may not have run. */
    function closeNow() {
        keepNow()
        if (tabbed) closeTab()
        else session.closeFile()
    }
    function save(recreate) {
        if (busy || !ready) return
        if (banner === "deleted" && !recreate) {
            recreatePopup.open()
            return
        }
        busy = true
        saving = "save"
        sent = mine
        session.saveFile(file.folder, file.path, mine, banner === "deleted" ? "" : baseHash, banner === "deleted")
    }
    function saveMerged() {
        if (busy || !ready) return
        busy = true
        saving = "merged"
        sent = mergedArea.text
        session.saveFile(file.folder, file.path, sent, conflictPopup.diskHash, conflictPopup.diskHash === "")
    }
    function choose(choice) {
        if (busy || !ready) return
        busy = true
        sent = mine
        session.settleConflict(file.folder, file.path, choice, mine)
    }

    function download() {
        if (!ready) return
        downloadDialog.selectedFile = session.homeFolder() + "/" + encodeURIComponent(file.name)
        downloadDialog.open()
    }

    Connections {
        target: viewer.session
        function onFileSaved(folder, path, outcome, hash, message) {
            if (viewer.file === null || folder !== viewer.file.folder || path !== viewer.file.path || viewer.saving === "") return
            const merged = viewer.saving === "merged"
            viewer.busy = false
            viewer.saving = ""
            if (outcome === "conflict") {
                conflictPopup.ask()
                return
            }
            if (outcome !== "saved") {
                viewer.status = "Could not save it: " + message
                return
            }
            if (merged) {
                viewer.setMine(viewer.sent)
                conflictPopup.settled()
            }
            viewer.baseText = viewer.sent
            viewer.baseHash = hash
            viewer.banner = ""
            viewer.status = "Saved"
            viewer.forget()
        }
        function onConflictSettled(folder, path, outcome, hash, diskText, copy, message) {
            if (viewer.file === null || folder !== viewer.file.folder || path !== viewer.file.path || !viewer.busy) return
            viewer.busy = false
            if (outcome === "failed") {
                viewer.status = "Could not do that: " + message
                return
            }
            if (outcome === "compare") {
                conflictPopup.compare(diskText, hash, viewer.sent)
                return
            }
            conflictPopup.settled()
            viewer.banner = ""
            viewer.forget()
            if (outcome === "overwritten") {
                viewer.baseText = viewer.sent
                viewer.baseHash = hash
                viewer.status = "Saved over the version on disk"
                return
            }
            viewer.setMine(diskText)
            viewer.baseText = diskText
            viewer.baseHash = hash
            viewer.status = outcome === "copied" ? "Saved yours as " + copy.slice(copy.lastIndexOf("/") + 1) : "Your edits were dropped"
        }
        // Over a new link: the file is watched again, and may have changed meanwhile.
        function onStateChanged() {
            if (viewer.file === null || viewer.session.state !== "connected") return
            viewer.session.followFilesAgain()
            if (viewer.ready) viewer.session.statFile(viewer.file.folder, viewer.file.path)
        }
        function onFilesActed(action, folder, path, detail, code, message) {
            if (viewer.file === null || folder !== viewer.file.folder || path !== viewer.file.path) return
            if (action === "reload") {
                // What was read before still shows.
                viewer.updatedOnLoad = false
                viewer.status = "Could not read it again: " + message
            } else if (action === "download" && viewer.downloading === viewer.place) {
                viewer.downloading = ""
                viewer.status = code === "" && message === "" ? "Saved to " + detail : "Could not download it: " + message
            }
        }
        // A change on disk: an unedited file reloads in place; an edited one gets a banner. A disk holding what this
        // viewer last read or saved is no change: a save's own write is told too.
        function onFileChanged(folder, path, change) {
            if (!viewer.ready || folder !== viewer.file.folder || path !== viewer.file.path) return
            if (change === "deleted") viewer.banner = "deleted"
            else viewer.session.statFile(folder, path)
        }
        function onFileStatted(folder, path, hash, gone) {
            if (!viewer.ready || folder !== viewer.file.folder || path !== viewer.file.path || gone) return
            if (hash !== "" && hash === viewer.baseHash) {
                if (viewer.banner === "deleted") viewer.banner = ""
                return
            }
            if (viewer.dirty) {
                viewer.banner = "changed"
                return
            }
            viewer.updatedOnLoad = true
            viewer.session.reloadFile(false)
        }
        // Open in browser: the page's one-time link opens in the browser; a share that ended is read again (Share as a
        // page shows once more).
        function onShareLinkMade(id, url, ended) {
            if (id !== viewer.linkFor) return
            viewer.linkFor = ""
            if (url !== "") Qt.openUrlExternally(url)
            else if (ended) viewer.session.readShares()
        }
        function onSharesSaidChanged() {
            if (!viewer.pageAsked) return
            viewer.pageAsked = false
            let said = null
            try {
                said = JSON.parse(viewer.session.sharesSaid)
            } catch (error) {
                return
            }
            if (said.failed === true) viewer.status = "Could not share it: " + said.text
        }
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 8
        spacing: 4

        RowLayout {
            Layout.fillWidth: true
            spacing: 6
            Label {
                Layout.fillWidth: true
                text: viewer.file === null ? "" : viewer.file.name + (viewer.dirty ? "<font color=\"" + Theme.t3 + "\"> · edited</font>" : "")
                textFormat: Text.StyledText
                color: Theme.t1
                font.pixelSize: Theme.px(14)
                elide: Text.ElideRight
            }
        }
        // The file's actions, on as many rows as the panel's width needs.
        Flow {
            Layout.fillWidth: true
            visible: viewer.ready
            spacing: 4
            PanelButton {
                visible: viewer.kind === "html" && viewer.pageShare === null && viewer.sharesList !== null
                    && viewer.sharesList.address !== null
                text: "Share as a page"
                tip: "Opens this page's folder to your paired devices"
                onClicked: {
                    viewer.pageAsked = true
                    viewer.session.sharePage(viewer.file.folder, viewer.file.path)
                }
            }
            PanelButton {
                visible: viewer.pageShare !== null
                text: "Open in browser"
                enabled: viewer.linkFor === ""
                onClicked: {
                    viewer.linkFor = viewer.pageShare.id
                    viewer.session.makeShareLink(viewer.pageShare.id)
                }
            }
            PanelButton {
                visible: viewer.kind === "markdown"
                text: viewer.rendered ? "Source" : "Rendered"
                onClicked: viewer.rendered = !viewer.rendered
            }
            PanelButton {
                visible: viewer.showsSource
                text: "Wrap"
                choice: true
                pressedLook: viewer.wrap
                onClicked: viewer.wrap = !viewer.wrap
            }
            PanelButton {
                visible: viewer.kind === "image"
                text: viewer.fit ? "100%" : "Fit"
                onClicked: viewer.fit = !viewer.fit
            }
            PanelButton {
                visible: viewer.editable && viewer.textual && !viewer.editing
                text: "Edit"
                onClicked: {
                    viewer.rendered = false
                    viewer.editing = true
                    editor.forceActiveFocus()
                }
            }
            PanelButton {
                visible: viewer.editable && (viewer.dirty || viewer.banner === "deleted")
                text: "Save"
                primary: true
                enabled: !viewer.busy
                onClicked: viewer.save(false)
            }
            PanelButton {
                visible: viewer.ready && !viewer.textual
                text: "Open with the system's app"
                onClicked: viewer.session.openFileWithSystem()
            }
            PanelButton {
                id: downloadButton
                visible: viewer.ready
                tip: "Download"
                Accessible.name: "Download"
                leftPadding: 6
                rightPadding: 6
                contentItem: Icon {
                    shape: "arrow-down"
                    size: 16
                    color: downloadButton.hovered ? Theme.t1 : Theme.t2
                }
                onClicked: viewer.download()
            }
            PanelButton {
                id: openTabButton
                visible: viewer.tabbable && viewer.file !== null
                tip: "Open as tab"
                Accessible.name: "Open as tab"
                leftPadding: 6
                rightPadding: 6
                contentItem: Icon {
                    shape: "panel-top"
                    size: 16
                    color: openTabButton.hovered ? Theme.t1 : Theme.t2
                }
                onClicked: viewer.openAsTab(viewer.file.folder, viewer.file.path)
            }
            PanelButton {
                id: closeButton
                tip: "Close the file"
                Accessible.name: "Close the file"
                leftPadding: 6
                rightPadding: 6
                contentItem: Icon {
                    shape: "x"
                    size: 16
                    color: closeButton.hovered ? Theme.t1 : Theme.t2
                }
                // With unsaved edits it asks first, as the web's viewer does; the edits stay kept here either way and
                // come back when the file opens again (round 13: Qt closed without a word).
                onClicked: viewer.dirty ? closeAsk.open() : viewer.closeNow()
            }
            AppAlert {
                id: closeAsk
                title: "Close without saving?"
                words: "Your edits to " + (viewer.file === null ? "this file" : viewer.file.name) + " are not saved."
                cancel: "Keep editing"
                action: "Close it"
                danger: true
                onAccepted: viewer.closeNow()
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // Changed on disk while edited: Compare, or Reload (dropping the edits).
        Rectangle {
            Layout.fillWidth: true
            visible: viewer.banner === "changed"
            implicitHeight: changedRow.implicitHeight + 8
            radius: Theme.radius(6)
            color: Qt.rgba(Theme.warn.r, Theme.warn.g, Theme.warn.b, 0.1)
            Accessible.role: Accessible.AlertMessage
            RowLayout {
                id: changedRow
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 4
                Label {
                    Layout.fillWidth: true
                    text: "Changed on disk while you were editing."
                    color: Theme.t1
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                }
                PanelButton { text: "Compare"; onClicked: viewer.choose("compare") }
                PanelButton { text: "Reload"; onClicked: viewer.choose("discard") }
            }
        }
        Rectangle {
            Layout.fillWidth: true
            visible: viewer.banner === "deleted"
            implicitHeight: deletedWords.implicitHeight + 12
            radius: Theme.radius(6)
            color: Qt.rgba(Theme.warn.r, Theme.warn.g, Theme.warn.b, 0.1)
            Accessible.role: Accessible.AlertMessage
            Label {
                id: deletedWords
                anchors.fill: parent
                anchors.margins: 6
                anchors.leftMargin: 8
                text: "Deleted on disk. Saving puts it back."
                color: Theme.t1
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
        }
        Rectangle {
            Layout.fillWidth: true
            visible: viewer.banner === "restored"
            implicitHeight: restoredRow.implicitHeight + 8
            radius: Theme.radius(6)
            color: Theme.l1
            RowLayout {
                id: restoredRow
                anchors.fill: parent
                anchors.leftMargin: 8
                anchors.rightMargin: 4
                Label {
                    Layout.fillWidth: true
                    text: "Restored unsaved edits."
                    color: Theme.t1
                    font.pixelSize: Theme.px(12)
                }
                PanelButton {
                    text: "Drop them"
                    onClicked: {
                        viewer.setMine(viewer.baseText)
                        viewer.banner = ""
                        viewer.forget()
                    }
                }
            }
        }
        Label {
            Layout.fillWidth: true
            visible: viewer.status !== ""
            text: viewer.status
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            visible: viewer.file !== null && (viewer.file.saveProblem ?? "") !== ""
            text: viewer.file ? viewer.file.saveProblem ?? "" : ""
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }

        // What the file is: reading, failed, shown in its viewer. It takes the rest of the pane, its words at the top:
        // with nothing else filling the column, the layout spread the toolbar and these words over the pane (round 26).
        Label {
            Layout.fillWidth: true
            Layout.fillHeight: true
            verticalAlignment: Text.AlignTop
            visible: viewer.file !== null && viewer.file.state !== "shown"
            WaitProbe { name: "files: a file"; screen: "files"; waiting: viewer.file !== null && viewer.file.state === "reading" }
            text: viewer.file === null ? ""
                : viewer.file.state === "reading" ? "Reading…"
                : "Could not open it: " + viewer.file.error + (/[.!?]$/.test(viewer.file.error) ? "" : ".")
            color: viewer.file !== null && viewer.file.state === "failed" ? Theme.bad : Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            Layout.fillHeight: true
            verticalAlignment: Text.AlignTop
            visible: viewer.kind === "other"
            text: viewer.file ? "This file (" + Attach.sizeText(viewer.file.size) + ") can't be shown here: open it with the system's app." : ""
            color: Theme.t2
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        // The source being edited (Ctrl+S saves).
        ScrollView {
            id: readScroll
            readonly property Item wheel: SmoothScroll { parent: readScroll; anchors.fill: parent; z: 10; flickable: readScroll.contentItem as Flickable }
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: viewer.showsSource && viewer.editing
            clip: true
            RowLayout {
                width: parent.availableWidth
                spacing: 6
                Text {
                    text: viewer.sourceLineNumbers
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                    horizontalAlignment: Text.AlignRight
                    verticalAlignment: Text.AlignTop
                    wrapMode: Text.NoWrap
                    TextMetrics {
                        id: editLineMetrics
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(13)
                        text: String(viewer.sourceLineCount)
                    }
                    Layout.preferredWidth: editLineMetrics.width + 6
                }
                TextArea {
                    id: editor
                    Layout.fillWidth: true
                    textFormat: TextEdit.PlainText
                    wrapMode: viewer.wrap ? TextEdit.Wrap : TextEdit.NoWrap
                    selectByMouse: true
                    persistentSelection: true
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                    selectionColor: Theme.accentFill
                    background: null
                    Accessible.name: "Edit " + (viewer.file ? viewer.file.name : "")
                    onTextChanged: viewer.mine = text
                    Keys.onPressed: (event) => {
                        if (event.key === Qt.Key_S && (event.modifiers & Qt.ControlModifier)) {
                            event.accepted = true
                            if (viewer.dirty || viewer.banner === "deleted") viewer.save(false)
                        }
                    }
                    SyntaxHighlighter {
                        textEdit: editor
                        definition: viewer.editing && viewer.file ? Tools.syntaxName(Tools.languageFromPath(viewer.file.path)) : ""
                        theme: Repository.defaultTheme(Theme.dark ? Repository.DarkTheme : Repository.LightTheme)
                    }
                }
            }
        }
        Flickable {
            id: page
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: viewer.ready && viewer.kind !== "other" && viewer.kind !== "pdf" && !(viewer.showsSource && viewer.editing)
            clip: true
            contentWidth: shown.width + 10
            contentHeight: shown.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            ScrollBar.horizontal: AppScrollBar {}
            Loader {
                id: shown
                // Unwrapped source and a picture at 100% are as wide as they are; the rest as wide as the panel.
                width: shown.item === null ? page.width - 10
                    : (viewer.kind === "text" || viewer.kind === "html") && !viewer.wrap ? Math.max(page.width - 10, shown.item.implicitWidth)
                    : viewer.kind === "image" && !viewer.fit ? Math.max(page.width - 10, shown.item.sourceSize.width)
                    : page.width - 10
                sourceComponent: !viewer.ready ? null
                    : viewer.kind === "markdown" ? (viewer.rendered ? markdownFile : textFile)
                    : viewer.kind === "text" || viewer.kind === "html" ? textFile
                    : viewer.kind === "image" ? pictureFile : null
            }
        }
        // A PDF, drawn by Qt PDF (`PdfPage.qml`); without Qt PDF, or a PDF it cannot read, the system's app opens it.
        Loader {
            id: pdfView
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: viewer.kind === "pdf" && !pdfFailed.visible
            source: viewer.kind === "pdf" ? "PdfPage.qml" : ""
            onLoaded: item.source = Qt.binding(() => viewer.file !== null && viewer.file.pdf !== undefined ? viewer.file.pdf : "")
        }
        Label {
            id: pdfFailed
            Layout.fillWidth: true
            visible: viewer.kind === "pdf" && (pdfView.status === Loader.Error || (pdfView.item !== null && pdfView.item.failed))
            text: "This PDF can't be drawn here: open it with the system's app."
            color: Theme.t2
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        // A long text read to its first 2 MB: read-only until all of it is read.
        RowLayout {
            Layout.fillWidth: true
            visible: viewer.ready && viewer.textual && viewer.file.cut === true
            Label {
                Layout.fillWidth: true
                text: viewer.file ? "Showing the first 2 MB of " + Attach.sizeText(viewer.file.size) + ", read-only." : ""
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            PanelButton { text: "Load all"; onClicked: viewer.session.reloadFile(true) }
        }
    }

    Component {
        id: markdownFile
        MarkdownText {
            markdown: viewer.mine
            knownIds: viewer.knownIds
            folder: viewer.file.folder
            from: viewer.file.from ?? ""
            session: viewer.session
            fontSize: Theme.px(14)
            onOpenThread: (id) => viewer.openThread(id)
            onAnchorAt: (item, y) => {
                page.contentY = Math.max(0, Math.min(item.mapToItem(page.contentItem, 0, y).y - 8,
                    page.contentHeight - page.height))
            }
            onSaid: (text) => viewer.said(text)
        }
    }
    Component {
        id: textFile
        ListView {
            id: sourceList
            SmoothScroll {}
            clip: true
            spacing: 0
            boundsBehavior: Flickable.StopAtBounds
            implicitWidth: viewer.wrap ? 0 : viewer.sourceUnwrappedWidth
            implicitHeight: page.height
            height: page.height
            model: viewer.sourceLineCount
            delegate: RowLayout {
                width: sourceList.width
                spacing: 6
                Text {
                    text: String(index + 1)
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                    horizontalAlignment: Text.AlignRight
                    verticalAlignment: Text.AlignTop
                    wrapMode: Text.NoWrap
                    Layout.preferredWidth: String(viewer.sourceLineCount).length * sourceTextMetrics.advanceWidth + 6
                    // At the top of its line, beside its first row when the line wraps.
                    Layout.alignment: Qt.AlignTop
                }
                Text {
                    text: viewer.sourceLineHtml(index)
                    textFormat: Text.RichText
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                    wrapMode: viewer.wrap ? Text.WordWrap : Text.NoWrap
                    verticalAlignment: Text.AlignTop
                    Layout.fillWidth: true
                }
            }
            ScrollBar.vertical: AppScrollBar {}
        }
    }
    Component {
        id: pictureFile
        Image {
            source: viewer.file.image ?? ""
            fillMode: Image.PreserveAspectFit
            horizontalAlignment: Image.AlignLeft
            // Fit: as large as the panel allows, never larger than the picture; 100%: its own size.
            height: !viewer.fit ? sourceSize.height
                : sourceSize.width > 0 ? Math.min(sourceSize.height, width * sourceSize.height / sourceSize.width) : 0
            asynchronous: true
            cache: false
        }
    }

    // A save met a file changed on disk: the four ways out, then Compare's merge.
    Popup {
        id: conflictPopup
        /** "ask" or "compare". */
        property string stage: "ask"
        property string diskText: ""
        property string diskHash: ""
        /** Each side's changed lines, 0-based. */
        property var marks: ({ "left": [], "right": [] })
        function ask() {
            stage = "ask"
            open()
        }
        function compare(text, hash, yours) {
            diskText = text
            diskHash = hash
            diskArea.text = text
            mergedArea.text = yours
            stage = "compare"
            marks = Merge.changedLines(text, yours)
            open()
        }
        function settled() {
            close()
            stage = "ask"
        }
        parent: Overlay.overlay
        modal: true
        focus: true
        closePolicy: Popup.CloseOnEscape
        anchors.centerIn: Overlay.overlay
        width: stage === "compare" ? Math.min(Overlay.overlay ? Overlay.overlay.width - 80 : 900, 980) : 480
        padding: 20
        background: PopSurface {}
        Overlay.modal: Scrim {}
        contentItem: ColumnLayout {
            spacing: 10
            DialogTitle { Layout.fillWidth: true; text: "This file changed since you opened it" }
            Label {
                Layout.fillWidth: true
                text: conflictPopup.stage === "compare" ? "Merge on the right, then save it."
                    : (viewer.file ? viewer.file.name : "") + " was changed on disk, by an agent or someone else. Nothing is overwritten unless you choose it."
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            GridLayout {
                visible: conflictPopup.stage === "compare"
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(Overlay.overlay ? Overlay.overlay.height * 0.6 : 480, 640)
                columns: 2
                columnSpacing: 8
                rowSpacing: 4
                Label { text: "On disk now"; color: Theme.t3; font.pixelSize: Theme.px(12); Layout.fillWidth: true }
                Label { text: "Yours: merge here"; color: Theme.t3; font.pixelSize: Theme.px(12); Layout.fillWidth: true }
                ScrollView {
                    id: diskScroll
                    readonly property Item wheel: SmoothScroll { parent: diskScroll; anchors.fill: parent; z: 10; flickable: diskScroll.contentItem as Flickable }
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    Layout.preferredWidth: 1
                    clip: true
                    TextArea {
                        id: diskArea
                        readOnly: true
                        textFormat: TextEdit.PlainText
                        wrapMode: TextEdit.NoWrap
                        selectByMouse: true
                        color: Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                        selectionColor: Theme.accentFill
                        background: MergeMarks { area: diskArea; lines: conflictPopup.marks.left; tint: Theme.badBase }
                        Accessible.name: "On disk now"
                    }
                }
                ScrollView {
                    id: mergedScroll
                    readonly property Item wheel: SmoothScroll { parent: mergedScroll; anchors.fill: parent; z: 10; flickable: mergedScroll.contentItem as Flickable }
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    Layout.preferredWidth: 1
                    clip: true
                    TextArea {
                        id: mergedArea
                        textFormat: TextEdit.PlainText
                        wrapMode: TextEdit.NoWrap
                        selectByMouse: true
                        color: Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                        selectionColor: Theme.accentFill
                        background: MergeMarks { area: mergedArea; lines: conflictPopup.marks.right; tint: Theme.accentFill }
                        Accessible.name: "Yours: merge here"
                        onTextChanged: if (conflictPopup.stage === "compare") remark.restart()
                    }
                }
            }
            Timer {
                id: remark
                interval: 300
                onTriggered: conflictPopup.marks = Merge.changedLines(conflictPopup.diskText, mergedArea.text)
            }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                PanelButton {
                    visible: conflictPopup.stage === "ask"
                    text: "Discard mine"
                    enabled: !viewer.busy
                    onClicked: viewer.choose("discard")
                }
                PanelButton {
                    visible: conflictPopup.stage === "ask"
                    text: "Save as copy"
                    enabled: !viewer.busy
                    onClicked: viewer.choose("copy")
                }
                PanelButton {
                    visible: conflictPopup.stage === "ask"
                    text: "Overwrite"
                    enabled: !viewer.busy
                    onClicked: viewer.choose("overwrite")
                }
                PanelButton {
                    visible: conflictPopup.stage === "ask"
                    text: "Compare"
                    primary: true
                    enabled: !viewer.busy
                    onClicked: viewer.choose("compare")
                }
                PanelButton {
                    visible: conflictPopup.stage === "compare"
                    text: "Save merged"
                    primary: true
                    enabled: !viewer.busy
                    onClicked: viewer.saveMerged()
                }
            }
        }
    }

    // Saving a file deleted on disk makes it again: asked first.
    Popup {
        id: recreatePopup
        parent: Overlay.overlay
        modal: true
        focus: true
        closePolicy: Popup.CloseOnEscape
        anchors.centerIn: Overlay.overlay
        width: 400
        padding: 20
        background: PopSurface {}
        Overlay.modal: Scrim {}
        contentItem: ColumnLayout {
            spacing: 10
            DialogTitle { Layout.fillWidth: true; text: "Put the file back?" }
            Label {
                Layout.fillWidth: true
                text: (viewer.file ? viewer.file.name : "") + " was deleted on disk. Saving makes it again with your text."
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                PanelButton { text: "Cancel"; onClicked: recreatePopup.close() }
                PanelButton {
                    text: "Save it again"
                    primary: true
                    onClicked: {
                        recreatePopup.close()
                        viewer.save(true)
                    }
                }
            }
        }
    }

    FileDialog {
        id: downloadDialog
        title: "Download"
        fileMode: FileDialog.SaveFile
        currentFolder: viewer.session.homeFolder()
        onAccepted: {
            const local = Attach.copiedPaths(String(selectedFile), "")[0]
            if (local === undefined || viewer.file === null) return
            viewer.downloading = viewer.place
            viewer.status = "Downloading…"
            viewer.session.downloadFile(viewer.file.folder, viewer.file.path, local)
        }
    }

    // A side of Compare: its changed lines tinted behind the text (the side's background, so they scroll with it).
    component MergeMarks: Rectangle {
        id: marks
        property TextArea area: null
        /** The changed lines, 0-based. */
        property var lines: []
        property color tint: "transparent"
        color: Theme.panel
        border.color: Theme.l2
        radius: Theme.radius(6)
        /** Where each line starts in the side's text. */
        readonly property var starts: {
            const text = marks.area === null ? "" : marks.area.text
            const found = [0]
            for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) found.push(at + 1)
            return found
        }
        Repeater {
            model: marks.lines
            Rectangle {
                required property int modelData
                readonly property rect line: marks.area === null || modelData >= marks.starts.length ? Qt.rect(0, 0, 0, 0)
                    : marks.area.positionToRectangle(marks.starts[modelData])
                x: 1
                y: line.y
                width: marks.width - 2
                height: line.height
                color: Qt.rgba(marks.tint.r, marks.tint.g, marks.tint.b, 0.18)
            }
        }
    }
}
