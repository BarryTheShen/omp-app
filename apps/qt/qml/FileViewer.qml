import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Dialogs
import org.kde.syntaxhighlighting
import app.omp.desktop
import "segments.mjs" as Seg
import "attach.mjs" as Attach
import "tools.mjs" as Tools
import "merge.mjs" as Merge
import "filetree.mjs" as Files
import "mdblocks.mjs" as Md

// The open file (#8, #10), as the web's viewer (`panels/files/FileViewer.tsx`): its name and place, then a Markdown file
// rendered or as source, text in the theme's code colours, a picture fitted or at 100%, a PDF's pages, a Word, PowerPoint or
// Excel file as the pages its server makes of it, sound and video with their controls, a CSV or TSV file as a table, JSON
// that folds, an HTML file's page, a notebook's cells, what is inside an archive, or for any other file the words that it
// cannot be shown here. Text is edited
// and saved against the hash it was opened with: a conflict stops and asks (Discard mine, Save as copy, Overwrite,
// Compare); a change on disk reloads an unedited file in place and puts a banner over an edited one; unsaved edits are kept
// on this computer and come back. Open with the system's app saves it here and opens it there; Close puts the viewer away.
Rectangle {
    id: viewer
    required property var session
    /** Workbench's thread ids, which become links in a Markdown file. */
    property var knownIds: null
    signal openThread(string id)
    signal said(string text)
    color: "transparent"

    readonly property var file: session === null ? null : Files.viewedFile(session.viewedFile)
    readonly property bool ready: file !== null && file.state === "shown"
    readonly property string kind: ready ? file.viewer : ""
    readonly property bool textual: kind === "text" || otherView !== ""
    /** The view a text has beside its source, by the name of its button; "" for none. */
    readonly property string otherView: kind === "markdown" || kind === "html" ? "Rendered" : kind === "table" ? "Table"
        : kind === "json" ? "Folds" : kind === "notebook" ? "Notebook" : ""
    /** Its other view is of what the session read in it (`parts`). */
    readonly property bool parted: kind === "table" || kind === "json" || kind === "notebook"
    /** What is in a table, a JSON file, a notebook or an archive, as the session read it; null until then. */
    readonly property var parts: session === null || session.viewedParts === "" ? null : JSON.parse(session.viewedParts)
    /** A message's file: only to look at. */
    readonly property bool readOnly: file !== null && file.readOnly === true
    readonly property bool editable: ready && file.editable === true
    readonly property bool showsSource: kind === "text" || (otherView !== "" && !rendered)
    readonly property string place: file === null ? "" : file.folder + "\u0000" + file.path
    /** The server is making the pages of an Office file. */
    readonly property bool making: file !== null && file.making === true
    /** Why this file is not shown here, for one that would be; "" for none. */
    readonly property string unshown: {
        if (kind === "image")
            return shown.item?.status === Image.Error ? "This picture can't be drawn here: open it with the system's app." : ""
        const failed = drawn.none || (drawn.view !== null && drawn.view.failed)
        if (kind === "pdf") return failed ? "This PDF can't be drawn here: open it with the system's app." : ""
        if (kind === "audio" || kind === "video")
            return media.status === Loader.Error || (media.item !== null && media.item.failed)
                ? "This " + (kind === "audio" ? "sound" : "video") + " can't be played here: open it with the system's app." : ""
        if (kind === "archive") return file.why ?? ""
        if (kind !== "pages" || file === null) return ""
        return file.why !== undefined ? file.why : failed ? "Could not show its pages: they can't be drawn here." : ""
    }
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
    /** All of a long file is on its way (Load all). */
    property bool allComes: false
    /** A reload after a change on disk says "Updated" once read. */
    property bool updatedOnLoad: false
    /** What is kept on this computer: the text last kept, and whether anything may be kept. */
    property string keptText: ""
    property bool keptAny: false
    readonly property bool dirty: ready && textual && mine !== baseText
    /** `mine` as the scripts keep it, for what reads it line by line: each reading of a string property is a string anew,
     *  and as each counts its whole length, a file of 4,000 lines had the garbage collected 40 times as it opened, the
     *  window standing still for a second and more. */
    readonly property var source: mine
    readonly property var sourceLineStarts: {
        const text = source
        const starts = [0]
        for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1)) starts.push(at + 1)
        return starts
    }
    /** The numbers' right edge beside a source: 3 px of a column at least 20 px wide (the web's editor). */
    readonly property real numbered: Math.max(20, 8 + String(sourceLineCount).length * sourceTextMetrics.advanceWidth) - 3
    readonly property int sourceLineCount: sourceLineStarts.length
    /** The source's colours (`omp_core::files::colouring`), null until they are there: a long one's come after its words. */
    readonly property var colouring: session === null || session.viewedColours === "" ? null : JSON.parse(session.viewedColours)
    readonly property real sourceUnwrappedWidth: {
        if (wrap) return 0
        const text = source
        const starts = sourceLineStarts
        let longest = 0
        for (let index = 0; index < starts.length; index++) {
            const start = starts[index]
            let end = index + 1 < starts.length ? starts[index + 1] - 1 : text.length
            if (end > start && text.charAt(end - 1) === "\r") end--
            longest = Math.max(longest, end - start)
        }
        return (longest + String(starts.length).length) * sourceTextMetrics.advanceWidth + 26
    }

    TextMetrics {
        id: sourceTextMetrics
        font.family: Theme.mono
        font.pixelSize: Theme.px(13)
        text: "M"
    }

    function sourceLineAt(index) {
        const start = sourceLineStarts[index]
        let end = index + 1 < sourceLineCount ? sourceLineStarts[index + 1] - 1 : source.length
        if (end > start && source.charAt(end - 1) === "\r") end--
        return source.slice(start, end)
    }
    function sourceLineHtml(index) {
        const text = sourceLineAt(index)
        if (colouring === null) return Seg.codeHtml(null, text, colours)
        const { names, at, of } = colouring
        const start = sourceLineStarts[index]
        // The first run that starts in the line: the one before it goes on into the line.
        let low = 0
        let high = at.length
        while (low < high) {
            const middle = (low + high) >> 1
            if (at[middle] <= start) low = middle + 1
            else high = middle
        }
        const parts = []
        for (let run = Math.max(0, low - 1); run < at.length && at[run] < start + text.length; run++) {
            const from = Math.max(0, at[run] - start)
            const to = run + 1 < at.length ? Math.min(text.length, at[run + 1] - start) : text.length
            if (to > from) parts.push([names[of[run]], text.slice(from, to)])
        }
        return Seg.codeHtml(parts, text, colours)
    }
    /** The text its other view is of (`parted`), which the session reads anew once it was edited. */
    property string viewed: ""
    onRenderedChanged: takeOtherView()
    /** Which of its two views a file showed last is how it opens the next time. */
    function keepsSource(kind) { return kind === "table" || kind === "json" }
    function takeOtherView() {
        if (!ready || !parted) return
        if (!rendered) {
            // One that is only looked at came without its words.
            if (file.text !== undefined || mine !== "") return
            baseText = session.viewedText()
            setMine(baseText)
        } else if (file.text !== undefined && mine !== viewed) {
            viewed = mine
            session.previewAgain(mine)
        }
    }
    function setMine(text) {
        // As it is in the editor already, read again after a save: what can be undone and the cursor stay.
        if (text === mine) return
        mine = text
        Qt.callLater(takeOtherView)
        if (editor.filled) fillEditor(text, editor.below())
    }
    /** The editor holds the text only while it is edited: it lays out every line of it, seen or not. */
    onEditingChanged: if (!editing && editor.filled) fillEditor("", 0)
    // Its colours are chosen while it is empty: chosen over words that are in, Qt lays the whole text out again for each
    // line it colours, and 5,000 lines held the window for 5 s and more. A long text goes in part by part: the first
    // lines at once, up to the `least`-th character (what is on the screen, and the cursor), the others between frames.
    function fillEditor(text, least) {
        const language = editing && file !== null ? Tools.syntaxName(Tools.languageFromPath(file.path)) : ""
        editor.filling = true
        if (language !== editor.language || Theme.dark !== editor.dark) editor.text = ""
        editor.language = language
        editor.dark = Theme.dark
        editor.numbers = ""
        editor.whole = text
        editor.put = editor.partEnd(text, 0, least)
        editor.text = text.slice(0, editor.put)
        editor.filled = editing
        editor.filling = false
        Pace.addText(editor.textDocument, "", editor.put === text.length)
    }
    // Another theme: a short text keeps what can be undone; a long one is put in again, where it was.
    Connections {
        target: Theme
        function onDarkChanged() {
            if (!editor.filled || viewer.sourceLineCount < 500) {
                editor.dark = Theme.dark
                return
            }
            const list = readScroll.contentItem
            const [top, cursor] = [list.contentY, editor.cursorPosition]
            viewer.fillEditor(viewer.mine, Math.max(cursor, editor.below()))
            editor.filling = true
            editor.cursorPosition = cursor
            editor.filling = false
            Pace.settle(readScroll)
            list.contentY = top
        }
    }

    // A file read: a new one starts fresh; unsaved edits kept from last time come back over it. Read from `file` itself:
    // the bindings made from it (`ready`, `textual`, `place`) are not up to date yet while this runs.
    onFileChanged: {
        const shown = file
        allComes = false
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
        // A closed file's text goes with it: the editor has every line of it laid out, 66 MB for a long one.
        if (shown === null) {
            editing = false
            baseText = ""
            setMine("")
        }
        if (shown !== null && shown.state === "reading") {
            read = true
            updatedOnLoad = false
        }
        if (shown === null || shown.state !== "shown") return
        const stale = !read && at !== loadedPlace && shown.editable === true
        read = false
        if (at !== loadedPlace) {
            editing = false
            rendered = !keepsSource(shown.viewer) || !session.keptAsSource(shown.folder, shown.path)
            status = (shown.foreign ?? null) !== null ? "This file is in " + shown.foreign + ", not UTF-8: it is shown, but not edited here."
                : putAway === "" ? "" : "Your unsaved edits to " + putAway + " are kept: they come back when you open it."
            putAway = ""
            busy = false
            saving = ""
        }
        loadedPlace = at
        if (updatedOnLoad) {
            updatedOnLoad = false
            status = "Updated"
        }
        if (["text", "markdown", "html", "table", "json", "notebook"].indexOf(shown.viewer) === -1 || typeof shown.text !== "string") {
            baseHash = shown.hash ?? ""
            banner = ""
            // The words of a table, JSON or notebook that is only looked at come when its source is asked for.
            baseText = ""
            setMine("")
            Qt.callLater(takeOtherView)
            return
        }
        const kept = shown.unsaved ?? null
        const restore = kept !== null && shown.editable === true
        held = { folder: shown.folder, path: shown.path, name: shown.name }
        baseText = shown.text
        viewed = shown.text
        baseHash = restore ? (kept.hash ?? "") : (shown.hash ?? "")
        setMine(restore ? kept.text : shown.text)
        Qt.callLater(takeOtherView)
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

    /** Closes the file, keeping unsaved edits first: the 2-second keep may not have run. */
    function closeNow() {
        keepNow()
        session.closeFile()
    }
    /** With unsaved edits it asks first, as the web's viewer does; the edits stay kept here either way and come back when
     *  the file opens again (round 13: Qt closed without a word). */
    function close() {
        if (dirty) closeAsk.open()
        else closeNow()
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
                viewer.allComes = false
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
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // The file's name, and its actions at the right: beside it where 128 px of the name have room, else under it
        // (the web's `flex-wrap`), on as many rows as they need.
        Item {
            id: head
            readonly property bool beside: actions.natural === 0 || width >= 148 + actions.natural
            Layout.fillWidth: true
            implicitHeight: beside ? 36 : 26 + actions.height + 4
            Label {
                x: 8
                y: head.beside ? 9 : 4
                width: head.width - 16 - (head.beside && actions.natural > 0 ? actions.natural + 4 : 0)
                text: viewer.file === null ? "" : Md.escapeHtml(viewer.file.name) + (viewer.dirty ? "<font color=\"" + Theme.t3 + "\"> · edited</font>" : "")
                textFormat: Text.StyledText
                color: Theme.t1
                font.pixelSize: Theme.body
                elide: Text.ElideRight
            }
            Flow {
                id: actions
                readonly property real natural: {
                    let sum = 0
                    for (const each of children) if (each.visible && each.width > 0) sum += each.width + spacing
                    return Math.ceil(Math.max(0, sum - spacing))
                }
                x: head.width - 8 - width
                y: head.beside ? 4 : 26
                width: Math.min(natural, head.width - 16)
                visible: viewer.ready
                spacing: 4
                Loader {
                    active: viewer.kind === "html" && !viewer.readOnly
                    visible: active && item !== null && item.visible
                    sourceComponent: PageShare {
                        session: viewer.session
                        folder: viewer.file.folder
                        path: viewer.file.path
                        onRefused: (words) => viewer.status = "Could not share it: " + words
                    }
                }
                PanelButton {
                    visible: viewer.otherView !== ""
                    text: viewer.rendered ? "Source" : viewer.otherView
                    onClicked: {
                        if (viewer.keepsSource(viewer.kind)) viewer.session.keepAsSource(viewer.file.folder, viewer.file.path, viewer.rendered)
                        viewer.rendered = !viewer.rendered
                    }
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
                    // An icon as the others beside it: its words took the row's width, and × stood on a line of its own.
                    tip: "Open with the system's app"
                    leftPadding: 6
                    rightPadding: 6
                    contentItem: Icon {
                        shape: "external-link"
                        size: 16
                        color: Theme.t1
                    }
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
                        shape: "download"
                        size: 16
                        color: Theme.t1
                    }
                    onClicked: viewer.download()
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
                        color: Theme.t1
                    }
                    onClicked: viewer.close()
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
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // Changed on disk while edited: Compare, or Reload (dropping the edits).
        Rectangle {
            Layout.fillWidth: true
            visible: viewer.banner === "changed"
            implicitHeight: changedRow.implicitHeight + 8
            radius: Theme.radius(6)
            color: Qt.rgba(Theme.warnBase.r, Theme.warnBase.g, Theme.warnBase.b, 0.1)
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
            color: Qt.rgba(Theme.warnBase.r, Theme.warnBase.g, Theme.warnBase.b, 0.1)
            Accessible.role: Accessible.AlertMessage
            Label {
                id: deletedWords
                anchors.fill: parent
                anchors.margins: 6
                anchors.leftMargin: 8
                text: viewer.editable ? "Deleted on disk. Saving puts it back." : "Deleted on disk."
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
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.topMargin: 2
            Layout.bottomMargin: 2
            visible: viewer.status !== ""
            text: viewer.status
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.topMargin: 2
            Layout.bottomMargin: 2
            visible: viewer.file !== null && (viewer.file.saveProblem ?? "") !== ""
            text: viewer.file ? viewer.file.saveProblem ?? "" : ""
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }

        // What the file is: reading, failed, shown in its viewer. It takes the rest of the room, its words at the top:
        // with nothing else filling the column, the layout spread the toolbar and these words over it (round 26).
        Label {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 12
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
            Layout.margins: 12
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
            // Filled once it has its width: in another, all of it is laid out again.
            onVisibleChanged: {
                if (!visible || editor.filled) return
                Pace.settle(parent)
                viewer.fillEditor(viewer.mine, 0)
            }
            clip: true
            RowLayout {
                // As wide as a line that is not broken: past the editor's own edge nothing is drawn, nor can it be pressed.
                width: viewer.wrap ? readScroll.availableWidth : Math.max(readScroll.availableWidth, implicitWidth)
                spacing: 9
                Item {
                    Layout.alignment: Qt.AlignTop
                    Layout.preferredWidth: viewer.numbered
                    Text {
                        width: parent.width
                        y: editor.topPadding + editor.numbersAt
                        text: viewer.editing ? editor.numbers : ""
                        color: Theme.t3
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(13)
                        horizontalAlignment: Text.AlignRight
                        verticalAlignment: Text.AlignTop
                        wrapMode: Text.NoWrap
                    }
                }
                TextArea {
                    id: editor
                    Layout.fillWidth: true
                    Layout.alignment: Qt.AlignTop
                    /**
                     * The lines' numbers (`Pace.numbers`) from a view above the view to one under it, and where they begin: read
                     * when the lines are others, not for every key. Of a file of 24,000 lines all of them were one text, set
                     * anew with each Enter: 0.2 s.
                     */
                    property string numbers: ""
                    property real numbersAt: 0
                    property real numberedFrom: 0
                    property real numberedTo: 0
                    property int had: 0
                    function count(moved) {
                        // Of the first part at once, then of all of it.
                        if (comes && numbers !== "" && moved !== true) return
                        if (!viewer.showsSource || !viewer.editing || width <= 0) return
                        const list = readScroll.contentItem
                        numberedFrom = list.contentY - list.height
                        numberedTo = list.contentY + 2 * list.height
                        const said = Pace.numbers(textDocument, numberedFrom, numberedTo)
                        const cut = said.indexOf("\n")
                        numbersAt = Number(said.slice(0, cut))
                        numbers = said.slice(cut + 1)
                    }
                    function countAround() {
                        const list = readScroll.contentItem
                        if (list.contentY < numberedFrom || list.contentY + list.height > numberedTo) count(true)
                    }
                    Connections {
                        target: readScroll.contentItem
                        function onContentYChanged() { editor.countAround() }
                        function onHeightChanged() { editor.countAround() }
                    }
                    onLineCountChanged: Qt.callLater(count)
                    onWidthChanged: Qt.callLater(count)
                    Connections {
                        target: viewer
                        function onWrapChanged() { Qt.callLater(editor.count) }
                        function onEditingChanged() { Qt.callLater(editor.count) }
                        function onShowsSourceChanged() { Qt.callLater(editor.count) }
                    }
                    textFormat: TextEdit.PlainText
                    wrapMode: viewer.wrap ? TextEdit.Wrap : TextEdit.NoWrap
                    selectByMouse: true
                    persistentSelection: true
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                    selectionColor: Theme.accentFill
                    padding: 0
                    topPadding: 4
                    bottomPadding: 4
                    rightPadding: 8
                    // The line the cursor is on.
                    background: Item {
                        Rectangle { x: -6; y: editor.cursorRectangle.y; width: parent.width + 6; height: editor.cursorRectangle.height; color: Theme.l1 }
                    }
                    Accessible.name: "Edit " + (viewer.file ? viewer.file.name : "")
                    /** Its text is being put in, not typed (it is the file's then, its line ends too). */
                    property bool filling: false
                    property bool filled: false
                    /** What it is filled with, and how much of that is in. What is typed before all of it is waits (`Pace.addText`). */
                    property string whole: ""
                    property int put: 0
                    readonly property bool comes: put < whole.length
                    /** Where the part of `text` that goes in next ends, from `start` on: with a line, after `least` and 300 lines. */
                    function partEnd(text, start, least) {
                        let end = start
                        for (let line = 0; line < 300 || end <= least; line++) {
                            end = text.indexOf("\n", end) + 1
                            if (end === 0) return text.length
                        }
                        return end
                    }
                    /** The last character on the screen. */
                    function below() {
                        const list = readScroll.contentItem
                        return positionAt(width, list.contentY + list.height)
                    }
                    Timer {
                        interval: 1
                        repeat: true
                        running: editor.comes
                        onTriggered: {
                            const text = editor.whole
                            const start = editor.put
                            const end = editor.partEnd(text, start, 0)
                            editor.filling = true
                            Pace.addText(editor.textDocument, text.slice(start, end), false)
                            editor.filling = false
                            editor.put = end
                            if (editor.comes) return
                            editor.whole = ""
                            editor.put = 0
                            Qt.callLater(editor.count)
                            Pace.addText(editor.textDocument, "", true)
                        }
                    }
                    /** The mouse is down on it: what is pressed or marked stays under the pointer. */
                    property bool held: false
                    onPressed: held = true
                    onReleased: held = false
                    onCursorPositionChanged: if (!filling && !held && activeFocus) Qt.callLater(follow)
                    /** Brings the cursor's place into view, as the web's editor does: Ctrl+End, an arrow past the edge and
                     *  what was typed below it went on out of sight. */
                    function follow() {
                        const list = readScroll.contentItem
                        const { x, y, width: wide, height: high } = mapToItem(list.contentItem, cursorRectangle)
                        if (y - topPadding < list.contentY) list.contentY = Math.max(0, y - topPadding)
                        else list.contentY = Math.max(list.contentY, y + high + bottomPadding - list.height)
                        if (viewer.wrap) return
                        if (x < list.contentX + viewer.numbered) list.contentX = Math.max(0, x - viewer.numbered - 40)
                        else list.contentX = Math.max(list.contentX, x + wide + 40 - list.width)
                    }
                    /** What its colours are for (`fillEditor`). */
                    property string language: ""
                    property bool dark: true
                    onTextChanged: {
                        // Pasted or dropped with the mouse before all of it was in: the rest belongs to it.
                        if (!filling) viewer.mine = comes ? text + whole.slice(put) : text
                        // More than a key: as many lines may break at other places.
                        if (Math.abs(length - had) > 1) Qt.callLater(count)
                        had = length
                    }
                    Keys.onPressed: (event) => {
                        held = false
                        if (event.key === Qt.Key_S && (event.modifiers & Qt.ControlModifier)) {
                            event.accepted = true
                            if (viewer.dirty || viewer.banner === "deleted") viewer.save(false)
                        }
                    }
                    SyntaxHighlighter {
                        id: colours
                        Component.onCompleted: Pace.holdColours(colours)
                        textEdit: editor
                        definition: editor.language
                        theme: Repository.defaultTheme(editor.dark ? Repository.DarkTheme : Repository.LightTheme)
                    }
                }
            }
        }
        Flickable {
            id: page
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: (viewer.showsSource || viewer.kind === "image" || (viewer.kind === "markdown" && viewer.rendered))
                && !(viewer.showsSource && viewer.editing) && viewer.unshown === ""
            clip: true
            /** The room about what it shows (the web's `.tr-root` about a rendered page): by what is there, not by the file.
             *  As a file closed, a long page became wider and all its words were laid out once more before they went. */
            readonly property int room: shown.sourceComponent === markdownFile ? 24 : shown.sourceComponent === pictureFile ? 8 : 0
            contentWidth: shown.width + 2 * room
            contentHeight: shown.implicitHeight + 2 * room
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            ScrollBar.horizontal: AppScrollBar {}
            Loader {
                id: shown
                readonly property real space: page.width - 2 * page.room
                x: page.room
                y: page.room
                // Unwrapped source and a picture at 100% are as wide as they are; the rest as wide as the panel.
                width: shown.item === null ? space
                    : shown.sourceComponent === textFile && !viewer.wrap ? Math.max(space, shown.item.implicitWidth)
                    : viewer.kind === "image" && !viewer.fit ? Math.max(space, shown.item.sourceSize.width)
                    : space
                sourceComponent: !viewer.ready ? null
                    : viewer.showsSource ? textFile
                    : viewer.kind === "markdown" ? markdownFile
                    : viewer.kind === "image" ? pictureFile : null
            }
        }
        // An Office file's pages on their way: said once they take longer than those that were made before do.
        Label {
            id: makingWords
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 12
            verticalAlignment: Text.AlignTop
            visible: viewer.making
            property bool late: false
            onVisibleChanged: late = false
            // Closed, or another one opened, it was left.
            readonly property bool inside: viewer.kind === "archive"
            WaitProbe { name: "files: pages"; screen: "files"; waiting: !viewer.ready || (viewer.making && !makingWords.inside) }
            WaitProbe { name: "files: an archive"; screen: "files"; waiting: !viewer.ready || (viewer.making && makingWords.inside) }
            Timer { interval: 300; running: viewer.making; onTriggered: makingWords.late = true }
            text: !late ? "" : inside ? "Reading what is inside\u2026" : "Making pages of it\u2026"
            color: Theme.t3
            font.pixelSize: Theme.px(13)
        }
        SheetRow {
            id: sheetRow
            Layout.fillWidth: true
            visible: drawn.visible && sheets.length > 0
            sheets: drawn.view === null ? [] : drawn.view.names
            shown: drawn.view === null ? 0 : drawn.view.sheet
            onPicked: (index) => drawn.view.goToSheet(index)
        }
        Rectangle { visible: sheetRow.visible; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        // A PDF, and an Office file's pages, drawn by Qt PDF (`PdfPage.qml`). Another version of the file is drawn over the
        // one before, at the reader's place in it.
        Item {
            id: drawn
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: view !== null && viewer.unshown === ""
            /** The `PdfPage`, and which file it is of. */
            property var view: null
            property string of: ""
            /** The one before, until the new one is drawn. */
            property var before: null
            /** This app has no Qt PDF. */
            property bool none: false
            readonly property string address: viewer.file !== null && viewer.file.pdf !== undefined ? viewer.file.pdf : ""
            onAddressChanged: take()
            Component.onCompleted: take()
            function take() {
                // Not `place`: it may not be up to date yet.
                const file = viewer.file
                const place = file === null ? "" : file.folder + "\u0000" + file.path
                const same = view !== null && of === place && address !== ""
                const from = same ? view.place() : null
                // One that was never drawn goes; the one before it still shows.
                if (same && (view.there || before === null)) {
                    letGo()
                    before = view
                } else {
                    if (!same) letGo()
                    if (view !== null) view.retire()
                }
                view = null
                if (address === "") return
                const page = Qt.createComponent("PdfPage.qml")
                none = page.status !== Component.Ready
                if (none) {
                    letGo()
                    return
                }
                of = place
                view = page.createObject(drawn, {
                    source: address, name: file.name, sheets: file.sheets === true,
                    from: from
                })
                view.anchors.fill = drawn
                if (viewer.activeFocus) view.takeKeys()
            }
            function letGo() {
                if (before !== null) before.retire()
                before = null
            }
            Connections {
                target: drawn.view
                function onThereChanged() { drawn.letGo() }
                function onFailedChanged() { drawn.letGo() }
            }
        }
        // Sound and video, from the copy on this computer (`MediaPage.qml`). They end with the file; how loud stays for the next.
        Loader {
            id: media
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: address !== "" && viewer.unshown === ""
            readonly property string address: viewer.file !== null && viewer.file.media !== undefined ? viewer.file.media : ""
            readonly property QtObject sound: QtObject {
                property real loud: 1
                property bool muted: false
            }
            onAddressChanged: take()
            Component.onCompleted: take()
            function take() {
                if (address === "") source = ""
                else setSource("MediaPage.qml", { source: address, name: viewer.file.name, video: viewer.file.viewer === "video", sound: sound })
            }
            onLoaded: if (viewer.activeFocus) item.forceActiveFocus()
        }
        // A table, JSON, a notebook or what is inside an archive.
        Loader {
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: active
            active: which !== null && viewer.parts !== null && viewer.unshown === ""
            sourceComponent: which
            readonly property Component which: viewer.kind === "archive" ? archiveFile : viewer.showsSource ? null
                : viewer.kind === "table" ? tableFile : viewer.kind === "json" ? jsonFile : viewer.kind === "notebook" ? notebookFile : null
        }
        // An HTML file's page, loaded by its file's name: the web engine starts only when one shows.
        Loader {
            readonly property bool wanted: viewer.kind === "html" && !viewer.showsSource
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: wanted
            onWantedChanged: {
                if (wanted) setSource("HtmlPage.qml", { name: viewer.file.name, source: Qt.binding(() => viewer.mine) })
                else source = ""
            }
        }
        NotShown {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 12
            visible: viewer.unshown !== ""
            why: viewer.unshown
            onOpened: viewer.session.openFileWithSystem()
            onDownloaded: viewer.download()
        }
        // A long text read to its first 2 MB: read-only until all of it is read.
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            visible: viewer.ready && viewer.textual && viewer.file.cut === true
            WaitProbe { name: "files: a file"; screen: "files"; waiting: viewer.allComes }
            Label {
                Layout.fillWidth: true
                text: viewer.file ? "Showing the first 2 MB of " + Attach.sizeText(viewer.file.size) + ", read-only." : ""
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            PanelButton {
                text: viewer.allComes ? "Loading\u2026" : "Load all"
                enabled: !viewer.allComes
                onClicked: {
                    viewer.allComes = true
                    viewer.session.reloadFile(true)
                }
            }
        }
    }

    Component {
        id: markdownFile
        MarkdownText {
            markdown: viewer.mine
            formats: 400000
            gradual: true
            knownIds: viewer.knownIds
            folder: viewer.file.folder
            from: viewer.file.from ?? ""
            session: viewer.session
            readOnly: viewer.readOnly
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
        id: tableFile
        TablePage { session: viewer.session; name: viewer.file?.name ?? ""; parts: viewer.parts; whole: viewer.file?.cut !== true }
    }
    Component {
        id: jsonFile
        JsonPage { session: viewer.session; name: viewer.file?.name ?? ""; parts: viewer.parts; colours: viewer.colours }
    }
    Component {
        id: notebookFile
        NotebookPage {
            session: viewer.session
            name: viewer.file?.name ?? ""
            parts: viewer.parts
            knownIds: viewer.knownIds
            folder: viewer.file?.folder ?? ""
            from: Files.parentOf(viewer.file?.path ?? "")
            readOnly: viewer.readOnly
            onOpenThread: (id) => viewer.openThread(id)
            onSaid: (text) => viewer.said(text)
        }
    }
    Component {
        id: archiveFile
        ArchivePage { name: viewer.file?.name ?? ""; parts: viewer.parts }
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
            topMargin: 4
            bottomMargin: 4
            readonly property real numbered: viewer.numbered
            /** The line last clicked, marked as the web's editor marks the one its cursor is on. */
            property int marked: 0
            // Its number, then its words 9 px on: a line is 1.4 of its size high.
            delegate: Item {
                width: sourceList.width
                height: words.height
                Rectangle {
                    visible: index === sourceList.marked
                    x: sourceList.numbered + 3
                    width: parent.width - x
                    height: parent.height
                    color: Theme.l1
                }
                TapHandler { onTapped: sourceList.marked = index }
                Label {
                    width: sourceList.numbered
                    horizontalAlignment: Text.AlignRight
                    text: String(index + 1)
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                }
                Text {
                    id: words
                    x: sourceList.numbered + 9
                    width: parent.width - x - 8
                    text: '<p style="margin:0; line-height:' + Theme.px(13) * 1.4 + 'px;">' + (viewer.sourceLineHtml(index) || "&nbsp;") + "</p>"
                    textFormat: Text.RichText
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                    wrapMode: viewer.wrap ? Text.WordWrap : Text.NoWrap
                }
            }
            ScrollBar.vertical: AppScrollBar {}
        }
    }
    Component {
        id: pictureFile
        Image {
            objectName: "picture"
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
    AppDialog {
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
        closePolicy: Popup.CloseOnEscape
        wide: 768
        title: "This file changed since you opened it"
        description: stage === "compare" ? "Merge on the right, then save it."
            : (viewer.file ? viewer.file.name : "") + " was changed on disk, by an agent or someone else. Nothing is overwritten unless you choose it."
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
        footer: [
            AppButton {
                visible: conflictPopup.stage === "ask"
                variant: "ghost"
                text: "Discard mine"
                enabled: !viewer.busy
                onClicked: viewer.choose("discard")
            },
            AppButton {
                visible: conflictPopup.stage === "ask"
                variant: "ghost"
                text: "Save as copy"
                enabled: !viewer.busy
                onClicked: viewer.choose("copy")
            },
            AppButton {
                visible: conflictPopup.stage === "ask"
                variant: "ghost"
                text: "Overwrite"
                enabled: !viewer.busy
                onClicked: viewer.choose("overwrite")
            },
            AppButton {
                text: conflictPopup.stage === "ask" ? "Compare" : "Save merged"
                enabled: !viewer.busy
                onClicked: if (conflictPopup.stage === "ask") viewer.choose("compare")
                           else viewer.saveMerged()
            }
        ]
    }

    // Saving a file deleted on disk makes it again: asked first.
    AppDialog {
        id: recreatePopup
        closePolicy: Popup.CloseOnEscape
        title: "Put the file back?"
        description: (viewer.file ? viewer.file.name : "") + " was deleted on disk. Saving makes it again with your text."
        footer: [
            AppButton { variant: "ghost"; text: "Cancel"; onClicked: recreatePopup.close() },
            AppButton {
                text: "Save it again"
                onClicked: {
                    recreatePopup.close()
                    viewer.save(true)
                }
            }
        ]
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
