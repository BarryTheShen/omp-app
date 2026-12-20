import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "threads.mjs" as T
import "keys.mjs" as KeyTable
import "wbkeys.mjs" as WbKeys
import "attach.mjs" as Attach

// One Workbench thread, as the web app's (`ThreadView` of `WorkbenchPanel.tsx`): Back and Close thread (or Reopen) on one
// row; the title (a click renames it); its state, Waiting on you, its kind (a menu), who opened it and when, its tags;
// its steps folded to one line; its links; the thread it is part of. Then the timeline: what stops the chat when it is
// this chat's, its sub-threads, each entry (words under their author, yours on a card; events as one muted line) and
// its asks to answer. The reply box at the foot. Opened, it shows what waits on you, else its newest entry; a new entry
// while you read at the end keeps the end in view. Shown, the thread counts as read on every device.
FocusScope {
    id: view
    required property var bench
    required property string threadId

    readonly property var read: {
        const shown = bench.shown
        return shown !== null && shown.summary.id === threadId ? shown : null
    }
    readonly property var summary: read ? read.summary : null
    readonly property var entries: read ? read.entries.filter((entry) => entry.type !== "answer" && entry.type !== "sent") : []
    readonly property var asks: read ? T.asksIn(read.entries) : new Map()
    readonly property var all: bench.all
    readonly property bool busy: bench.threadBusy
    readonly property string replyKey: "reply:" + threadId
    property bool placed: false
    property bool atEnd: true
    property bool stepsOpen: false
    property bool renaming: false
    /**
     * Each entry picture's bytes as a `data:` address, by "thread/name", read once with the thread's `image` call (the
     * web's `EntryImages`); "" while it reads, null when it could not be read.
     */
    property var pictureUrls: ({})
    function readPicture(name) {
        const key = threadId + "/" + name
        if (pictureUrls[key] !== undefined) return
        const reading = Object.assign({}, pictureUrls)
        reading[key] = ""
        pictureUrls = reading
        const shown = (url) => {
            const next = Object.assign({}, view.pictureUrls)
            next[key] = url
            view.pictureUrls = next
        }
        bench.call("image", { id: threadId, name: name },
                   (read) => shown(read === null ? null : "data:" + read.mimeType + ";base64," + read.data),
                   () => shown(null))
    }
    // Another thread in its place: it is placed afresh, its steps folded.
    onThreadIdChanged: {
        placed = false
        atEnd = true
        stepsOpen = false
        renaming = false
    }

    function focusReply() { reply.forceActiveFocus() }
    function sendReply() {
        const text = reply.text.trim()
        if (text === "" || busy) return
        const sent = replyPics.payload(text)
        bench.reply(threadId, sent.text, reply.text, sent.images)
    }
    // Shown, read: what was new is not any more, on every device; a window in the background marks it once looked at.
    function markSeen() {
        if (summary === null || summary.heardAt == null || summary.heardAt <= (summary.seenAt ?? 0)) return
        if (Qt.application.state !== Qt.ApplicationActive) return
        bench.call("seen", { id: threadId, at: summary.heardAt })
    }
    onSummaryChanged: markSeen()
    Connections {
        target: Qt.application
        function onStateChanged() { view.markSeen() }
    }
    onReplyKeyChanged: reply.text = bench.keptValue(replyKey) ?? ""
    Component.onCompleted: {
        reply.text = bench.keptValue(replyKey) ?? ""
        syncEntries()
    }

    // The timeline's rows, kept by entry id as the chat keeps its rows (`ChatView.sync`): an entry whose JSON changed is
    // set in place, a new one inserted, a gone one removed. Any change to the thread (a new entry, a seen mark) made a new
    // `entries`, and a list on it built its rows and their Markdown again from the first: 2 to 4 s of a frozen window on
    // the owner's laptop for a thread of 137 entries (2026-12-20).
    ListModel { id: entryRows }
    property var heldIds: []
    property var heldJsons: []
    onEntriesChanged: syncEntries()
    function syncEntries() {
        view.bench.session.noteActivity("thread-update")
        const list = view.entries
        const ids = view.heldIds
        const jsons = view.heldJsons
        const held = new Set(ids)
        // Another thread (or the first read): its entries go in at once, one change for the list.
        if (list.length > 0 && !list.some((entry) => held.has(entry.id))) {
            entryRows.clear()
            ids.length = 0
            jsons.length = 0
            const rows = []
            for (const entry of list) {
                const json = JSON.stringify(entry)
                ids.push(entry.id)
                jsons.push(json)
                rows.push({ json: json })
            }
            entryRows.append(rows)
            return
        }
        for (let at = 0; at < list.length; at++) {
            const id = list[at].id
            const json = JSON.stringify(list[at])
            if (at < ids.length && ids[at] === id) {
                if (jsons[at] !== json) {
                    entryRows.set(at, { json: json })
                    jsons[at] = json
                }
                continue
            }
            const found = held.has(id) ? ids.indexOf(id, at + 1) : -1
            if (found >= 0) {
                entryRows.remove(at, found - at)
                ids.splice(at, found - at)
                jsons.splice(at, found - at)
                if (jsons[at] !== json) {
                    entryRows.set(at, { json: json })
                    jsons[at] = json
                }
            } else {
                entryRows.insert(at, { json: json })
                ids.splice(at, 0, id)
                jsons.splice(at, 0, json)
            }
        }
        if (ids.length > list.length) {
            entryRows.remove(list.length, ids.length - list.length)
            ids.length = list.length
            jsons.length = list.length
        }
    }
    // What you wrote goes: the box keeps what was typed meanwhile, and the end comes into view.
    Connections {
        target: view.bench
        function onReplied(id, sent) {
            if (id !== view.threadId) return
            reply.text = T.afterSend(reply.text, sent)
            replyPics.clear()
            view.atEnd = true
        }
    }
    Keys.onEscapePressed: (event) => {
        if (reply.activeFocus && reply.text !== "") return
        event.accepted = true
        view.bench.back()
    }
    // R: the reply box; Alt+C closes or reopens the thread (the web's thread keys, `wbkeys.mjs`).
    function toggleState() {
        if (summary === null || busy) return
        bench.threadEdit("setState", { id: threadId, state: summary.state === "open" ? "closed" : "open" })
    }
    Keys.onPressed: (event) => {
        const action = WbKeys.threadAction(WbKeys.pressOf(event.key, event.text, event.modifiers, bench.typing(), false))
        if (action === null) return
        event.accepted = true
        if (action === "reply") focusReply()
        else toggleState()
    }
    // Alt+C as a shortcut of the window while the keys are in the thread: in its reply box a key handler would come too
    // late, as a text field types Alt+letter.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("workbenchClose").hotkey)
        enabled: view.activeFocus
        onActivated: view.toggleState()
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        // —— The head ——
        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 8
            Layout.rightMargin: 8
            Layout.topMargin: 6
            Layout.bottomMargin: 10
            spacing: 8
            RowLayout {
                Layout.fillWidth: true
                spacing: 4
                PanelButton { shape: "arrow-left"; text: "Threads"; tip: "Threads"; onClicked: view.bench.back() }
                Item { Layout.fillWidth: true }
                PanelButton {
                    visible: view.summary !== null && view.summary.owner !== null && view.summary.owner !== view.bench.here
                    text: "Open its chat"
                    onClicked: view.bench.session.openChat(view.summary.owner, "")
                }
                PanelButton {
                    visible: view.summary !== null
                    outlined: true
                    enabled: !view.busy
                    shape: view.summary && view.summary.state === "open" ? "check" : "circle-dot"
                    text: view.summary && view.summary.state === "open" ? "Close thread" : "Reopen"
                    tip: (view.summary && view.summary.state === "open" ? "Close thread" : "Reopen") + "  Alt+C"
                    onClicked: view.toggleState()
                }
            }
            Label {
                Layout.leftMargin: 4
                visible: view.read === null
                text: "Reading the thread…"
                color: Theme.t3
                font.pixelSize: Theme.px(13)
            }
            // The title: a click renames it; Enter or leaving keeps the name, Escape keeps the old one.
            Label {
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: view.summary !== null && !view.renaming
                text: view.summary ? view.summary.title : ""
                color: Theme.t1
                font.pixelSize: Theme.title
                font.weight: Font.DemiBold
                font.underline: titleHover.hovered && titleTap.enabled
                wrapMode: Text.Wrap
                Accessible.name: (view.summary ? view.summary.title : "") + ". Rename"
                ToolTip.visible: titleHover.hovered && titleTap.enabled
                ToolTip.text: "Rename"
                HoverHandler { id: titleHover; cursorShape: titleTap.enabled ? Qt.PointingHandCursor : Qt.ArrowCursor }
                TapHandler {
                    id: titleTap
                    enabled: !view.busy && view.summary !== null && view.summary.kind !== "briefing"
                    onTapped: {
                        titleField.done = false
                        titleField.text = view.summary.title
                        view.renaming = true
                        titleField.forceActiveFocus()
                        titleField.selectAll()
                    }
                }
            }
            TextField {
                id: titleField
                Layout.fillWidth: true
                visible: view.renaming
                maximumLength: 200
                color: Theme.t1
                font.pixelSize: Theme.title
                Accessible.name: "Thread name"
                background: Rectangle { implicitHeight: 30; radius: Theme.radius(6); color: Theme.panel; border.color: Theme.accent }
                property bool done: false
                function finish(value) {
                    if (done) return
                    done = true
                    view.renaming = false
                    const next = value === null ? "" : value.trim()
                    if (next !== "" && next !== view.summary.title) view.bench.threadEdit("setTitle", { id: view.threadId, title: next })
                }
                Keys.onReturnPressed: finish(text)
                Keys.onEnterPressed: finish(text)
                Keys.onEscapePressed: (event) => { event.accepted = true; finish(null) }
                onActiveFocusChanged: if (!activeFocus && visible) finish(text)
            }
            Flow {
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: view.summary !== null
                spacing: 8
                // Open or closed, as the web's badge: its icon and word on a pill.
                Rectangle {
                    id: stateBadge
                    readonly property bool open: view.summary !== null && view.summary.state === "open"
                    readonly property color ink: open ? Theme.ok : Theme.t2
                    implicitWidth: badgeRow.implicitWidth + 16
                    implicitHeight: badgeRow.implicitHeight + 4
                    radius: height / 2
                    color: open ? Qt.rgba(Theme.ok.r, Theme.ok.g, Theme.ok.b, 0.15) : Theme.l2
                    Row {
                        id: badgeRow
                        anchors.centerIn: parent
                        spacing: 4
                        Icon { anchors.verticalCenter: parent.verticalCenter; shape: stateBadge.open ? "circle-dot" : "circle-check"; size: 12; color: stateBadge.ink }
                        Label {
                            anchors.verticalCenter: parent.verticalCenter
                            text: stateBadge.open ? "Open" : "Closed"
                            color: stateBadge.ink
                            font.pixelSize: Theme.px(11)
                            font.weight: Font.Medium
                        }
                    }
                }
                Label {
                    visible: view.summary !== null && T.waitsOnYou(view.summary)
                    text: "Waiting on you"
                    color: Theme.warn
                    font.pixelSize: Theme.px(11)
                    font.weight: Font.Medium
                    leftPadding: 8
                    rightPadding: 8
                    topPadding: 2
                    bottomPadding: 2
                    background: Rectangle { radius: height / 2; color: Qt.rgba(Theme.warn.r, Theme.warn.g, Theme.warn.b, 0.15) }
                }
                // The kind is the person's to give too: the thread's chat is told to keep it.
                PanelButton {
                    id: kindButton
                    implicitHeight: 20
                    enabled: !view.busy && view.summary !== null && view.summary.kind !== "briefing"
                    shape: view.summary ? view.bench.kindIcon(view.summary.kind) : ""
                    text: view.summary ? T.kindLabel(view.summary.kind) : ""
                    trailing: enabled ? "chevron-down" : ""
                    tip: "Kind"
                    onClicked: kindMenu.popup()
                    Menu {
                        id: kindMenu
                        Repeater {
                            model: T.SORTED_KINDS
                            MenuItem {
                                required property string modelData
                                text: T.kindLabel(modelData)
                                icon.source: "icons/" + view.bench.kindIcon(modelData) + ".svg"
                                icon.color: Theme.t2
                                checkable: true
                                checked: view.summary !== null && view.summary.kind === modelData
                                onTriggered: if (modelData !== view.summary.kind) view.bench.threadEdit("setKind", { id: view.threadId, kind: modelData })
                            }
                        }
                    }
                }
                Label {
                    text: view.summary ? "opened " + T.whenText(view.summary.createdAt) + " by " + T.authorName(view.summary.createdBy, view.summary.owner) : ""
                    color: Theme.t3
                    font.pixelSize: Theme.px(11)
                    topPadding: 3
                }
                // Its tags: × takes one off, + adds one (found among the tags in use, or a new one).
                Repeater {
                    model: view.summary && view.summary.kind !== "briefing" ? (view.summary.tags ?? []) : []
                    PanelButton {
                        required property string modelData
                        implicitHeight: 20
                        text: "#" + modelData
                        trailing: "x"
                        tip: "Remove tag " + modelData
                        enabled: !view.busy
                        onClicked: view.bench.threadEdit("setTags", { id: view.threadId, tags: (view.summary.tags ?? []).filter((tag) => tag !== modelData) })
                    }
                }
                PanelButton {
                    visible: view.summary !== null && view.summary.kind !== "briefing"
                    implicitHeight: 20
                    enabled: !view.busy
                    text: "+ Tag"
                    tip: "Add a tag"
                    onClicked: tagPopup.open()
                    Popup {
                        id: tagPopup
                        y: parent.height + 4
                        width: 220
                        padding: 8
                        onOpened: { tagField.text = ""; tagField.forceActiveFocus() }
                        background: Rectangle { radius: Theme.radius(8); color: Theme.card; border.color: Theme.l3 }
                        readonly property var choices: view.summary ? T.tagsInUse(view.all).filter((tag) => !(view.summary.tags ?? []).includes(tag) && tag.includes(tagField.text.trim().toLowerCase())) : []
                        function add(tag) {
                            const clean = tag.trim().toLowerCase()
                            if (!/^[a-z0-9][a-z0-9._-]*$/.test(clean) || clean.length > 32) return
                            tagPopup.close()
                            view.bench.threadEdit("setTags", { id: view.threadId, tags: (view.summary.tags ?? []).concat([clean]) })
                        }
                        ColumnLayout {
                            width: parent.width
                            spacing: 4
                            TextField {
                                id: tagField
                                Layout.fillWidth: true
                                placeholderText: "Find or make a tag"
                                Accessible.name: "Tag"
                                color: Theme.t1
                                placeholderTextColor: Theme.t3
                                font.pixelSize: Theme.px(12)
                                background: Rectangle { implicitHeight: 26; radius: Theme.radius(6); color: Theme.panel; border.color: Theme.l3 }
                                Keys.onReturnPressed: tagPopup.add(text.trim() === "" && tagPopup.choices.length > 0 ? tagPopup.choices[0] : text)
                            }
                            Label {
                                Layout.fillWidth: true
                                visible: tagPopup.choices.length === 0
                                text: T.tagsInUse(view.all).length === 0 ? "No tags yet: type one." : "Letters and digits, then . - _ (32 at most)."
                                color: Theme.t3
                                font.pixelSize: Theme.px(11)
                                wrapMode: Text.Wrap
                            }
                            Repeater {
                                model: tagPopup.choices
                                PanelButton {
                                    required property string modelData
                                    Layout.fillWidth: true
                                    text: "#" + modelData
                                    onClicked: tagPopup.add(modelData)
                                }
                            }
                        }
                    }
                }
            }
            // Its steps folded to one line ("Step 3 of 5: Proxy"); open, the whole plan as a checklist.
            ColumnLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: view.summary !== null && view.summary.progress !== null
                spacing: 6
                readonly property var line: view.summary && view.summary.progress ? T.stepLine(view.summary.progress) : null
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 6
                    Icon {
                        visible: view.summary && view.summary.progress && view.summary.progress.steps !== undefined
                        shape: "chevron-right"
                        size: 14
                        rotation: view.stepsOpen ? 90 : 0
                        color: Theme.t3
                    }
                    Label { text: parent.parent.line ? parent.parent.line.count : ""; color: Theme.t2; font.pixelSize: Theme.px(11) }
                    Label {
                        Layout.fillWidth: true
                        text: parent.parent.line && parent.parent.line.next !== null ? parent.parent.line.next : ""
                        color: Theme.t1
                        font.pixelSize: Theme.px(11)
                        elide: Text.ElideRight
                    }
                    TapHandler {
                        enabled: view.summary !== null && view.summary.progress !== null && view.summary.progress.steps !== undefined
                        onTapped: view.stepsOpen = !view.stepsOpen
                    }
                }
                Rectangle {
                    Layout.fillWidth: true
                    implicitHeight: 4
                    radius: 2
                    color: Theme.l2
                    Rectangle {
                        height: parent.height
                        radius: 2
                        color: Theme.accent
                        width: view.summary && view.summary.progress ? parent.width * view.summary.progress.done / view.summary.progress.total : 0
                    }
                }
                Repeater {
                    model: view.stepsOpen && view.summary && view.summary.progress ? (view.summary.progress.steps ?? []) : []
                    RowLayout {
                        required property string modelData
                        required property int index
                        readonly property int done: view.summary.progress.done
                        Layout.fillWidth: true
                        spacing: 6
                        // The web's marks: a check done; a ring now (tinted) and to come.
                        Item {
                            Layout.alignment: Qt.AlignTop
                            implicitWidth: Theme.px(14)
                            implicitHeight: Theme.px(14)
                            Icon { anchors.centerIn: parent; visible: index < done; shape: "check"; size: 14; color: Theme.ok }
                            Rectangle {
                                anchors.centerIn: parent
                                visible: index >= done
                                width: Theme.px(10)
                                height: width
                                radius: width / 2
                                color: index === done ? Qt.rgba(Theme.accentInk.r, Theme.accentInk.g, Theme.accentInk.b, 0.3) : "transparent"
                                border.color: index === done ? Theme.accentInk : Theme.l4
                            }
                        }
                        Label {
                            Layout.fillWidth: true
                            text: modelData
                            color: index < done ? Theme.t3 : index === done ? Theme.t1 : Theme.t2
                            font.pixelSize: Theme.px(11)
                            font.weight: index === done ? Font.Medium : Font.Normal
                            wrapMode: Text.Wrap
                        }
                    }
                }
            }
            Flow {
                Layout.fillWidth: true
                Layout.leftMargin: 4
                visible: view.summary !== null && view.summary.links.length > 0
                spacing: 12
                Repeater {
                    model: view.summary ? view.summary.links : []
                    LinkLabel { required property var modelData; link: modelData; bench: view.bench }
                }
            }
            PanelButton {
                visible: view.summary !== null && (view.summary.parent ?? null) !== null
                text: "Part of " + (T.titleOf(view.all, view.summary ? view.summary.parent : null) ?? "another thread")
                onClicked: view.bench.openThread(view.summary.parent)
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // —— The timeline ——
        ListView {
            id: timeline
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            spacing: 12
            boundsBehavior: Flickable.StopAtBounds
            // Entries are built this far beyond the view, as the chat's rows are (`ChatView`, 2026-12-16): with ListView's
            // 320 px, its guess of the entries not built, the content's height and the end (`positionViewAtEnd` on each
            // change of height) followed one another without end; a thread of 130 entries froze the window for good and
            // took memory at 100–200 MB a second (the owner's desktop app, 2026-12-20; reproduced in a test window).
            cacheBuffer: 4000
            model: entryRows
            ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: 8 }
            // The wheel and touchpad as the chat scrolls (`SmoothScroll`, Zen's feel): Qt's own wheel moved a thread in
            // steps that jumped (the owner, 2026-12-20). Its moves are no Flickable movement, so whether the reader is at
            // the end (`atEnd`) is taken when one settles, as `onMovementEnded` takes it after a drag.
            SmoothScroll {
                parent: timeline
                anchors.fill: parent
                z: 10
                flickable: timeline
                onMoved: (up) => { if (up) view.atEnd = false }
                onSettled: view.atEnd = timeline.atYEnd
            }
            header: ColumnLayout {
                width: timeline.width
                spacing: 6
                Item { implicitHeight: 6 }
                // What stops the chat, when it is this chat's.
                Loader {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.rightMargin: 8
                    active: view.summary !== null && view.summary.owner === view.bench.here && view.bench.chatAsks.length > 0
                    visible: active
                    sourceComponent: view.bench.stopsComponent
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.rightMargin: 8
                    visible: view.all.some((one) => one.parent === view.threadId)
                    spacing: 2
                    Label {
                        readonly property var subs: T.subsOf(view.all, view.threadId)
                        text: "Sub-threads · " + subs.closed + "/" + subs.total + " closed"
                        color: Theme.t2
                        font.pixelSize: Theme.px(11)
                        font.weight: Font.Medium
                    }
                    Repeater {
                        model: view.all.filter((one) => one.parent === view.threadId)
                        ThreadRow {
                            required property var modelData
                            Layout.fillWidth: true
                            bench: view.bench
                            thread: modelData
                            editable: false
                            onOpened: view.bench.openThread(modelData.id)
                        }
                    }
                }
            }
            footer: Item { width: timeline.width; height: 12 }
            delegate: Item {
                id: entryItem
                required property string json
                required property int index
                readonly property var entry: JSON.parse(json)
                readonly property var event: T.eventText(entry)
                readonly property string who: T.authorName(entry.by, view.summary ? view.summary.owner : null)
                readonly property bool mine: entry.by.kind === "person"
                width: timeline.width
                implicitHeight: (event !== null ? eventRow.implicitHeight : wordsColumn.implicitHeight)
                // An event: one muted line after who did it.
                RowLayout {
                    id: eventRow
                    visible: entryItem.event !== null
                    x: 12
                    width: parent.width - 24
                    spacing: 6
                    Icon {
                        visible: shape !== ""
                        shape: view.bench.eventIcon(entryItem.event ? entryItem.event.icon : "")
                        size: 14
                        color: Theme.t3
                    }
                    Label {
                        Layout.fillWidth: true
                        textFormat: Text.StyledText
                        text: "<b>" + entryItem.who + "</b> " + (entryItem.event ? entryItem.event.text.replace(/&/g, "&amp;").replace(/</g, "&lt;") : "")
                        color: Theme.t3
                        font.pixelSize: Theme.px(11)
                        wrapMode: Text.Wrap
                    }
                    Label { text: T.sinceText(entryItem.entry.at, view.bench.now); color: Theme.t3; font.pixelSize: Theme.px(11) }
                }
                // Words: under their author and time, yours on a card.
                ColumnLayout {
                    id: wordsColumn
                    visible: entryItem.event === null
                    x: 12
                    width: parent.width - 24
                    spacing: 4
                    RowLayout {
                        spacing: 6
                        Label { text: entryItem.who; color: Theme.t2; font.pixelSize: Theme.px(11); font.weight: Font.Medium }
                        Label {
                            text: T.sinceText(entryItem.entry.at, view.bench.now)
                            color: Theme.t3
                            font.pixelSize: Theme.px(11)
                            ToolTip.visible: atHover.hovered
                            ToolTip.text: T.whenText(entryItem.entry.at)
                            HoverHandler { id: atHover }
                        }
                    }
                    Rectangle {
                        Layout.fillWidth: true
                        visible: entryItem.entry.type !== "question"
                        implicitHeight: words.implicitHeight + (entryItem.mine ? 12 : 0)
                        radius: Theme.radius(8)
                        color: entryItem.mine ? Theme.l1 : "transparent"
                        ColumnLayout {
                            id: words
                            x: entryItem.mine ? 10 : 0
                            y: entryItem.mine ? 6 : 0
                            width: parent.width - (entryItem.mine ? 20 : 0)
                            spacing: 4
                            Label {
                                visible: entryItem.entry.type === "update" && entryItem.entry.progress !== undefined
                                text: entryItem.entry.progress ? entryItem.entry.progress.done + " of " + entryItem.entry.progress.total + " steps done" : ""
                                color: Theme.t3
                                font.pixelSize: Theme.px(11)
                            }
                            // The text as Markdown, its links as a reply's (a thread's id opens that thread here).
                            MarkdownText {
                                Layout.fillWidth: true
                                visible: (entryItem.entry.text ?? "") !== ""
                                markdown: entryItem.entry.text ?? ""
                                knownIds: view.bench.knownIds
                                folder: view.bench.folder
                                session: view.bench.session
                                color: Theme.t1
                                fontSize: Theme.px(13)
                                onOpenThread: (id) => view.bench.openThread(id)
                                onAnchorAt: (item, y) => {
                                    const top = item.mapToItem(timeline.contentItem, 0, y).y - 8
                                    timeline.contentY = Math.max(timeline.originY,
                                        Math.min(top, timeline.originY + timeline.contentHeight - timeline.height))
                                }
                                onSaid: (text) => view.bench.said(text)
                            }
                            // The entry's pictures, drawn as the web draws them (at most 160 px high).
                            Flow {
                                Layout.fillWidth: true
                                visible: (entryItem.entry.images ?? []).length > 0
                                spacing: 6
                                Repeater {
                                    model: entryItem.entry.images ?? []
                                    delegate: Rectangle {
                                        id: entryPicture
                                        required property var modelData
                                        required property int index
                                        readonly property var url: view.pictureUrls[view.threadId + "/" + modelData.name]
                                        readonly property bool ready: picture.status === Image.Ready
                                        width: ready ? picture.width + 2 : 130
                                        height: ready ? picture.height + 2 : 96
                                        radius: Theme.radius(6)
                                        color: ready ? "transparent" : Theme.l1
                                        border.color: Theme.l2
                                        Component.onCompleted: view.readPicture(modelData.name)
                                        Image {
                                            id: picture
                                            x: 1
                                            y: 1
                                            readonly property real fit: implicitHeight > 0
                                                ? Math.min(1, 160 / implicitHeight, (timeline.width - 48) / implicitWidth) : 1
                                            width: implicitWidth * fit
                                            height: implicitHeight * fit
                                            source: typeof entryPicture.url === "string" ? entryPicture.url : ""
                                            asynchronous: true
                                            Accessible.name: "Image " + (entryPicture.index + 1) + " of " + entryItem.entry.images.length
                                        }
                                        Label {
                                            anchors.centerIn: parent
                                            visible: !entryPicture.ready
                                            text: entryPicture.url === null ? "Not found" : "Loading…"
                                            color: Theme.t3
                                            font.pixelSize: Theme.px(11)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Loader {
                        Layout.fillWidth: true
                        active: entryItem.entry.type === "question"
                        sourceComponent: ThreadAsk {
                            bench: view.bench
                            threadId: view.threadId
                            entry: entryItem.entry
                            ask: view.asks.get(entryItem.entry.id)
                        }
                    }
                }
            }
            onContentHeightChanged: if (view.atEnd && view.placed) Qt.callLater(timeline.positionViewAtEnd)
            onMovementEnded: view.atEnd = atYEnd
            onCountChanged: {
                if (count === 0) return
                if (!view.placed) {
                    view.placed = true
                    // Opened: what waits on you (its first unanswered ask), else the newest entry.
                    const waiting = view.entries.findIndex((entry) => entry.type === "question" && entry.questions.some((question) => !(view.asks.get(entry.id)?.sent.has(question.id) === true)))
                    if (waiting >= 0) {
                        view.atEnd = false
                        Qt.callLater(() => timeline.positionViewAtIndex(waiting, ListView.Beginning))
                    } else Qt.callLater(timeline.positionViewAtEnd)
                    return
                }
                if (view.atEnd) Qt.callLater(timeline.positionViewAtEnd)
            }
        }

        // —— The reply box ——
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: 8
            spacing: 4
            BoxPictures {
                id: replyPics
                Layout.fillWidth: true
                session: view.bench.session
                box: reply
            }
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: replyRow.implicitHeight + 12
                radius: Theme.radius(10)
                color: Theme.card
                border.color: reply.activeFocus || replyDrop.containsDrag ? Theme.l4 : Theme.l3
                // Pictures dropped on the box go in at the caret, as the web's box takes them.
                DropArea {
                    id: replyDrop
                    anchors.fill: parent
                    onEntered: (drag) => { drag.accepted = drag.hasUrls }
                    onDropped: (drop) => {
                        if (!drop.hasUrls) return
                        const addresses = []
                        for (const address of drop.urls) addresses.push(String(address))
                        replyPics.addPaths(Attach.copiedPaths(addresses.join("\n"), ""))
                        drop.accept(Qt.CopyAction)
                    }
                }
                RowLayout {
                    id: replyRow
                    x: 8
                    y: 6
                    width: parent.width - 16
                    spacing: 6
                    ScrollView {
                        Layout.fillWidth: true
                        Layout.preferredHeight: Math.min(200, reply.implicitHeight)
                        TextArea {
                            id: reply
                            placeholderText: "Reply in the thread…"
                            Accessible.name: "Write in the thread"
                            wrapMode: TextEdit.Wrap
                            color: Theme.t1
                            placeholderTextColor: Theme.t3
                            selectionColor: Theme.accentFill
                            font.pixelSize: Theme.px(13)
                            background: null
                            onTextChanged: view.bench.keep(view.replyKey, text)
                            // Enter sends, Shift+Enter starts a line.
                            Keys.onPressed: (event) => {
                                if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && !(event.modifiers & Qt.ShiftModifier)) {
                                    event.accepted = true
                                    view.sendReply()
                                } else if (event.matches(StandardKey.Paste)) {
                                    event.accepted = replyPics.paste()
                                }
                            }
                        }
                    }
                    ToolButton {
                        implicitWidth: 28
                        implicitHeight: 28
                        Layout.alignment: Qt.AlignBottom
                        Accessible.name: "Add images"
                        ToolTip.visible: hovered
                        ToolTip.text: "Add images"
                        onClicked: replyPics.pick()
                        contentItem: Item {
                            Icon { anchors.centerIn: parent; shape: "image-plus"; size: 16; color: parent.parent.hovered ? Theme.t1 : Theme.t3 }
                        }
                        background: Rectangle { radius: Theme.radius(4); color: parent.hovered ? Theme.l1 : "transparent" }
                    }
                    RoundSend {
                        enabled: !view.busy && reply.text.trim() !== ""
                        tip: "Send (Enter)"
                        onClicked: view.sendReply()
                    }
                }
            }
            Label {
                visible: view.busy || view.bench.threadProblem !== "" || replyPics.problem !== ""
                text: view.bench.threadProblem !== "" ? view.bench.threadProblem : replyPics.problem !== "" ? replyPics.problem : "Sending…"
                color: view.bench.threadProblem !== "" || replyPics.problem !== "" ? Theme.bad : Theme.t3
                font.pixelSize: Theme.px(11)
                Layout.fillWidth: true
                wrapMode: Text.Wrap
            }
        }
    }
}
