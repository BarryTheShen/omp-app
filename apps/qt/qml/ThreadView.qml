import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "attach.mjs" as Attach
import "settings.mjs" as S
import "threads.mjs" as T
import "keys.mjs" as KeyTable
import "wbkeys.mjs" as WbKeys
import "vendor/authority.mjs" as Q

// One Workbench thread, as the web app's (`ThreadView` of `WorkbenchPanel.tsx`): Back and Close thread (or Reopen) on one
// row; the title (a click renames it); its state, Waiting on you, its kind (a menu), who opened it and when, its tags, the
// chats that share it;
// its steps folded to one line; its links; the thread it is part of. Then the timeline: what stops the chat when it is
// this chat's, its sub-threads, each entry (words under their author, yours on a card; events as one muted line) and
// its asks to answer, in the order they were written; while no question that waits is in view, a line under it leads to
// the nearest (the web's `WaitingAway`). The reply box at the foot. Opened, a thread stands where
// it was left, unless there are new words or it was left at its end; else one that waits on you shows the first
// words you have not read, else what it asks, unless you wrote since; any other its newest entry. A new entry while you
// read at the end keeps the end in view. Shown, the thread counts as read on every device.
FocusScope {
    id: view
    required property var bench
    required property string threadId
    /** The list stands beside it (the dashboard): there is nowhere to go back to. */
    property bool listBeside: false
    /** What stands behind it, which its first button goes back to. */
    property string backTo: "Threads"
    /** The page shows it by itself: it is read once you take it up (`used`). */
    property bool glance: false
    /** Its part of the page is on the screen. */
    property bool onScreen: true
    /** You work in it: the keys are in it, or you scroll it. */
    signal used()
    onActiveFocusChanged: if (activeFocus) used()

    readonly property var read: {
        const shown = bench.shown
        return shown !== null && shown.summary.id === threadId ? shown : null
    }
    readonly property var summary: read ? read.summary : null
    readonly property var entries: read ? T.readingOrder(read.entries) : []
    readonly property var asks: read ? T.asksIn(read.entries) : new Map()
    readonly property var all: bench.all
    readonly property bool busy: bench.threadsBusy.includes(threadId) || sending
    /** It stands in the Workbench it is open in: its chat's own, or shared with it. */
    readonly property bool ofHere: summary !== null && bench.here !== "" && T.isOf(summary, bench.here, bench.shares)
    /** The chat its entries call "This chat". */
    readonly property var here: summary === null ? null : T.hereOf(summary.owner, bench.chatsWith(threadId), bench.here === "" ? null : bench.here)
    /** The folder its file links open in: that of the chat that has it, another's than the one it is read in too. */
    readonly property string folder: summary !== null && bench.folderOf(summary.owner ?? bench.mainChat) || bench.folder
    /** The chat that does a step, when it is said; "" for none. */
    function whose(step) {
        const chat = bench.shares[threadId]?.steps?.[step]
        return chat === undefined ? "" : chat === here ? "This chat" : bench.nameOf(chat)
    }
    /** Where its reply is kept; none while no thread is open. */
    readonly property string replyKey: threadId === "" ? "" : "reply:" + threadId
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
        leave()
        timeline.clear()
        stepsOpen = false
        renaming = false
    }

    /** The thread whose entries the timeline has. */
    property string placedId: ""
    /** Keeps where the thread is left, for when it is shown again. */
    function leave() {
        if (placedId === "") return
        const place = timeline.place()
        T.leave(placedId, place === null ? null : { entry: heldIds[place.index], under: place.under })
        placedId = ""
    }

    function focusReply() { reply.focusText() }
    // A message that did not go is back in its box: this one's while its thread shows.
    Connections {
        target: Boxes
        function onCameBack(from, text, problem) {
            if (from !== view.replyKey) return
            reply.show(text)
            view.bench.threadProblem = problem
        }
    }
    /** The thread is on its way to the server: it has nothing to rename, close or tag yet. */
    readonly property bool sending: summary !== null && summary.sending === true
    // Shown, read: what was new is not any more, on every device; a window in the background marks it once looked at.
    function markSeen() {
        // The Workbench stays made behind another panel, its thread open: nobody sees it there.
        if (!view.visible || view.glance || !view.onScreen) return
        if (summary === null || summary.heardAt == null || summary.heardAt <= (summary.seenAt ?? 0)) return
        if (Qt.application.state !== Qt.ApplicationActive) return
        bench.call("seen", { id: threadId, at: summary.heardAt })
    }
    onSummaryChanged: markSeen()
    onVisibleChanged: markSeen()
    onGlanceChanged: markSeen()
    onOnScreenChanged: markSeen()
    Connections {
        target: Qt.application
        function onStateChanged() { view.markSeen() }
    }
    KeptBox {
        key: view.replyKey
        onOpened: (text) => reply.show(text)
        onTaken: (before, next) => { if (reply.whole === before) reply.show(next) }
    }
    Component.onCompleted: syncEntries()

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
        if (view.read === null || view.read.summary.id !== view.placedId) view.leave()
        // Another thread (or the first read): its entries go in at once, one change for the list.
        if (list.length > 0 && !list.some((entry) => held.has(entry.id))) {
            timeline.clear()
            entryRows.clear()
            ids.length = 0
            jsons.length = 0
            const rows = []
            for (const entry of list) {
                const json = view.rowJson(entry)
                ids.push(entry.id)
                jsons.push(json)
                rows.push({ json: json })
            }
            entryRows.append(rows)
            view.placedId = view.threadId
            if (view.toWanted()) return
            const seenAt = view.summary.seenAt ?? 0
            const left = T.leftAt(view.threadId)
            if (T.opensWhereLeft(list, seenAt, left)) timeline.show(ids.indexOf(left.entry), left.under)
            else timeline.show(list.indexOf(T.opensAt(list, T.asksIn(view.read.entries), seenAt)))
            return
        }
        for (let at = 0; at < list.length; at++) {
            const id = list[at].id
            const json = view.rowJson(list[at])
            if (at < ids.length && ids[at] === id) {
                if (jsons[at] !== json) {
                    entryRows.set(at, { json: json })
                    jsons[at] = json
                }
                continue
            }
            // What was on its way is there: its row stays, or it was gone until the server's was drawn.
            if (at < ids.length && !held.has(id) && JSON.parse(jsons[at]).sending === true) {
                entryRows.set(at, { json: json })
                ids[at] = id
                jsons[at] = json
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
        view.toWanted()
    }
    /** An entry as its row holds it: with your own words that a chat put under it. */
    function rowJson(entry) {
        const quotes = view.read.quotes?.[entry.id]
        return JSON.stringify(quotes === undefined ? entry : Object.assign({}, entry, { quotes: quotes }))
    }
    /** Shows the entry the page opened this thread for, once it is there; whether it did. */
    function toWanted() {
        const wanted = bench.askWanted
        const row = wanted === null || wanted.thread !== placedId ? -1 : heldIds.indexOf(Q.standsAt(read.entries, wanted.ask))
        if (row < 0) return false
        bench.askWanted = null
        timeline.show(row)
        return true
    }
    Connections {
        target: view.bench
        function onAskWantedChanged() { view.toWanted() }
    }
    readonly property var waiting: T.waitingIn(entries, asks)
    onWaitingChanged: looks.restart()
    // Not `Qt.callLater`, which calls also once the thread is gone.
    Timer { id: looks; interval: 0; onTriggered: view.lookForWaiting() }
    /** The row of the nearest question that waits, while none is in view (-1: one is, or none waits), and its side. */
    property int away: -1
    property bool awayAbove: false
    function lookForWaiting() {
        let nearest = -1
        let above = false
        for (const id of view.waiting.asks) {
            const row = view.heldIds.indexOf(id)
            if (row < 0) continue
            const side = timeline.side(row, 40)
            if (side < 0) {
                nearest = row
                above = true
            } else {
                if (side === 0) nearest = -1
                else if (nearest < 0) nearest = row
                break
            }
        }
        view.awayAbove = above
        view.away = nearest
    }
    Connections {
        target: timeline
        enabled: view.waiting.asks.length > 0
        function onContentYChanged() { looks.restart() }
        function onContentHeightChanged() { looks.restart() }
        function onHeightChanged() { looks.restart() }
    }
    // What you wrote goes: the box keeps what was typed meanwhile, and what you wrote comes into view.
    Connections {
        target: view.bench
        function onReplied(id, sent) {
            if (id !== view.threadId) return
            reply.clearSent(sent)
            timeline.toEnd()
        }
    }
    Keys.onEscapePressed: (event) => {
        if (reply.active && reply.text !== "") return
        event.accepted = true
        view.bench.back()
    }
    // R: the reply box; Alt+C closes or reopens the thread (the web's thread keys, `wbkeys.mjs`).
    function toggleState() {
        if (summary === null || busy || sending) return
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

    // What stands in the head's line of facts, each in the middle of its line.
    component Fact: Item {
        default property alias held: factRow.data
        implicitWidth: factRow.implicitWidth + 4
        // As high as the line's highest: a tag or a chat with its × is 24 px, the rest 20.
        implicitHeight: Theme.px(tags.held.length > 0 || sharing.shown.length > 0 ? 24 : 20)
        Row {
            id: factRow
            anchors.verticalCenter: parent.verticalCenter
        }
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
                PanelButton { Layout.leftMargin: -4; visible: !view.listBeside; shape: "arrow-left"; text: view.backTo; tip: view.backTo; onClicked: view.bench.back() }
                Item { Layout.fillWidth: true }
                PanelButton {
                    visible: view.summary !== null && view.summary.owner !== null && !view.ofHere
                    words: Theme.t2
                    text: "Open its chat"
                    onClicked: view.Window.window.openChat(view.summary.owner, "")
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
                WaitProbe { name: "workbench: a thread"; screen: "workbench"; waiting: view.read === null }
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
                ToolTip.delay: Theme.tipDelay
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
            // Its state, kind, opening and tags in one line that wraps, each in the middle of its line; the tags stand
            // together, on a line of their own when they do not fit behind the rest (the web's `ThreadTags` list).
            Flow {
                id: facts
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.rightMargin: 4
                visible: view.summary !== null
                spacing: 4
                // Open or closed, as the web's badge: its icon and word on a pill.
                Fact {
                    Rectangle {
                        id: stateBadge
                        readonly property bool open: view.summary !== null && view.summary.state === "open"
                        readonly property color ink: open ? Theme.ok : Theme.t2
                        implicitWidth: badgeRow.implicitWidth + 16
                        implicitHeight: badgeRow.implicitHeight + 4
                        radius: height / 2
                        color: open ? Qt.rgba(Theme.okBase.r, Theme.okBase.g, Theme.okBase.b, 0.15) : Theme.l2
                        Row {
                            id: badgeRow
                            anchors.centerIn: parent
                            spacing: 4
                            Icon { anchors.verticalCenter: parent.verticalCenter; shape: stateBadge.open ? "circle-dot" : "circle-check"; size: 12; color: stateBadge.ink }
                            Label {
                                anchors.verticalCenter: parent.verticalCenter
                                text: stateBadge.open ? "Open" : "Closed"
                                color: stateBadge.ink
                                font.pixelSize: Theme.px(12)
                                font.weight: Font.Medium
                            }
                        }
                    }
                }
                Fact {
                    visible: view.summary !== null && T.waitsOnYou(view.summary)
                    Label {
                        text: "Waiting on you"
                        color: Theme.warn
                        font.pixelSize: Theme.px(12)
                        font.weight: Font.Medium
                        leftPadding: 8
                        rightPadding: 8
                        topPadding: 2
                        bottomPadding: 2
                        background: Rectangle { radius: height / 2; color: Qt.rgba(Theme.warnBase.r, Theme.warnBase.g, Theme.warnBase.b, 0.15) }
                    }
                }
                // The kind is the person's to give too: the thread's chat is told to keep it.
                Fact {
                    FactButton {
                        id: kindButton
                        enabled: !view.busy && view.summary !== null && view.summary.kind !== "briefing"
                        shape: view.summary ? view.bench.kindIcon(view.summary.kind) : ""
                        text: view.summary ? T.kindLabel(view.summary.kind) : ""
                        trailing: enabled ? "chevron-down" : ""
                        tip: "Kind: " + text
                        property var menu: null
                        onClicked: {
                            if (menu === null) menu = kindMenu.createObject(kindButton)
                            menu.under(kindButton)
                        }
                        Component {
                            id: kindMenu
                            KindMenu {
                                kind: view.summary?.kind ?? ""
                                bench: view.bench
                                onPicked: (kind) => view.bench.threadEdit("setKind", { id: view.threadId, kind: kind })
                            }
                        }
                    }
                }
                Fact {
                    Label {
                        text: view.summary ? "opened " + T.whenText(view.summary.createdAt) + " by " + T.authorName(view.summary.createdBy, view.here) : ""
                        color: Theme.t3
                        font.pixelSize: Theme.px(12)
                    }
                }
                // Its tags: × takes one off, + adds one (found among the tags in use, or a new one).
                Flow {
                    id: tags
                    visible: view.summary !== null && view.summary.kind !== "briefing"
                    spacing: 4
                    readonly property var held: view.summary && view.summary.kind !== "briefing" ? (view.summary.tags ?? []) : []
                    width: {
                        let all = addTag.implicitWidth
                        for (let i = 0; i < tagPills.count; i++) all += (tagPills.itemAt(i)?.implicitWidth ?? 0) + spacing
                        // 4 px more before what follows, as a `Fact`.
                        return Math.min(Math.ceil(all) + 4, facts.width)
                    }
                    Repeater {
                        id: tagPills
                        model: tags.held
                        Rectangle {
                            id: tagPill
                            required property string modelData
                            implicitWidth: tagRow.implicitWidth + 10
                            implicitHeight: Theme.px(24)
                            radius: height / 2
                            color: Theme.l2
                            Row {
                                id: tagRow
                                x: 8
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: 2
                                Label { anchors.verticalCenter: parent.verticalCenter; text: tagPill.modelData; textFormat: Text.PlainText; color: Theme.t2; font.pixelSize: Theme.px(12) }
                                AbstractButton {
                                    id: tagOff
                                    implicitWidth: Theme.px(20)
                                    implicitHeight: Theme.px(20)
                                    enabled: !view.busy
                                    Accessible.name: "Remove tag " + tagPill.modelData
                                    ToolTip.visible: hovered
                                    ToolTip.delay: Theme.tipDelay
                                    ToolTip.text: "Remove tag " + tagPill.modelData
                                    onClicked: view.bench.threadEdit("setTags", { id: view.threadId, tags: tags.held.filter((tag) => tag !== tagPill.modelData) })
                                    background: Rectangle { radius: height / 2; color: tagOff.hovered ? Theme.l3 : "transparent" }
                                    contentItem: Item { Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: tagOff.hovered ? Theme.t1 : Theme.t2 } }
                                }
                            }
                        }
                    }
                    FactButton {
                        id: addTag
                        enabled: !view.busy
                        shape: "plus"
                        shapeSize: 12
                        gap: 2
                        text: "Tag"
                        tip: "Add a tag"
                        onClicked: tagPopup.open()
                        Popup {
                            id: tagPopup
                            focus: true
                            y: parent.height + 4
                            width: 220
                            padding: 8
                            onOpened: { tagField.text = ""; tagField.forceActiveFocus() }
                            background: PopSurface { radius: Theme.radius(8) }
                            // Only while it is open: every thread there is may have its own, and each change of any made all their buttons again.
                            readonly property var choices: visible && view.summary ? T.tagsInUse(view.all).filter((tag) => !(view.summary.tags ?? []).includes(tag) && tag.includes(tagField.text.trim().toLowerCase())) : []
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
                                    Keys.onEnterPressed: tagPopup.add(text.trim() === "" && tagPopup.choices.length > 0 ? tagPopup.choices[0] : text)
                                }
                                Label {
                                    Layout.fillWidth: true
                                    visible: tagChoices.count === 0
                                    text: T.tagsInUse(view.all).length === 0 ? "No tags yet: type one." : "Letters and digits, then . - _ (32 at most)."
                                    color: Theme.t3
                                    font.pixelSize: Theme.px(12)
                                    wrapMode: Text.Wrap
                                }
                                ListView {
                                    id: tagChoices
                                    SmoothScroll {}
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: Math.min(contentHeight, Theme.px(240))
                                    visible: count > 0
                                    clip: true
                                    spacing: 4
                                    boundsBehavior: Flickable.StopAtBounds
                                    model: tagPopup.choices
                                    ScrollBar.vertical: AppScrollBar {}
                                    delegate: PanelButton {
                                        required property string modelData
                                        width: tagChoices.width
                                        text: modelData
                                        onClicked: tagPopup.add(modelData)
                                    }
                                }
                            }
                        }
                    }
                }
                ThreadChats {
                    id: sharing
                    visible: view.summary !== null && view.summary.kind !== "briefing" && view.bench.sharing
                    bench: view.bench
                    summary: view.summary
                    busy: view.busy
                    room: facts.width
                }
                // When its work is there, or was due.
                Fact {
                    readonly property var due: view.summary ? T.dueOf(view.summary, view.bench.etas, view.bench.now) : null
                    visible: due !== null
                    Label {
                        text: parent.parent.due ? parent.parent.due.text : ""
                        color: parent.parent.due && parent.parent.due.late ? Theme.warn : Theme.t3
                        font.pixelSize: Theme.px(12)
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
                    Label { text: parent.parent.line ? parent.parent.line.count : ""; color: Theme.t2; font.pixelSize: Theme.px(12) }
                    Label {
                        Layout.fillWidth: true
                        text: parent.parent.line && parent.parent.line.next !== null ? parent.parent.line.next : ""
                        color: Theme.t1
                        font.pixelSize: Theme.px(12)
                        elide: Text.ElideRight
                    }
                    TapHandler {
                        enabled: view.summary !== null && view.summary.progress !== null && view.summary.progress.steps !== undefined
                        onTapped: view.stepsOpen = !view.stepsOpen
                    }
                }
                // How far, under the line while the plan is open (or has no steps to open).
                Rectangle {
                    visible: view.stepsOpen || (view.summary !== null && view.summary.progress !== null && view.summary.progress.steps === undefined)
                    Layout.fillWidth: true
                    implicitHeight: 4
                    radius: 2
                    color: Theme.l2
                    Rectangle {
                        height: parent.height
                        radius: 2
                        color: Theme.accentFill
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
                            readonly property string who: view.whose(modelData)
                            text: who === "" ? modelData : S.escapeHtml(modelData) + '<span style="font-weight:400;color:' + Theme.t3 + '"> · ' + S.escapeHtml(who) + "</span>"
                            textFormat: who === "" ? Text.PlainText : Text.RichText
                            color: index < done ? Theme.t3 : index === done ? Theme.t1 : Theme.t2
                            font.pixelSize: Theme.px(12)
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
            Label {
                visible: view.summary !== null && (view.summary.parent ?? null) !== null
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.rightMargin: 4
                text: "Part of " + (T.titleOf(view.all, view.summary ? view.summary.parent : null) ?? "another thread")
                textFormat: Text.PlainText
                color: partHover.hovered ? Theme.t1 : Theme.t2
                font.pixelSize: Theme.px(12)
                font.underline: partHover.hovered
                wrapMode: Text.Wrap
                Accessible.role: Accessible.Link
                Accessible.name: text
                HoverHandler { id: partHover; cursorShape: Qt.PointingHandCursor }
                TapHandler { onTapped: view.bench.openThread(view.summary.parent) }
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // —— The timeline ——
        SteadyList {
            id: timeline
            objectName: "thread-entries"
            onMoved: view.used()
            lead: 12
            Layout.fillWidth: true
            Layout.fillHeight: true
            model: entryRows
            header: ColumnLayout {
                spacing: 6
                // This chat's own has the room over what stops it (the web's `pt-2`), stopped or not.
                Item { implicitHeight: view.ofHere ? 20 : 12 }
                Loader {
                    Layout.fillWidth: true
                    Layout.leftMargin: 8
                    Layout.rightMargin: 8
                    active: view.ofHere && view.bench.stops > 0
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
                        font.pixelSize: Theme.px(12)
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
            footer: Item { implicitHeight: 12 }
            delegate: SteadyRow {
                id: row
                required property string json
                list: timeline
                sourceComponent: Item {
                    id: entryItem
                    readonly property var entry: JSON.parse(row.json)
                    readonly property var event: T.eventText(entry)
                    readonly property string who: T.authorName(entry.by, view.here)
                    readonly property bool mine: entry.by.kind === "person"
                    readonly property var sent: Attach.splitAttached(entry.text ?? "")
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
                            text: "<font color=\"" + Theme.t2 + "\">" + S.escapeHtml(entryItem.who) + "</font> " + (entryItem.event ? S.escapeHtml(entryItem.event.text) : "")
                            color: Theme.t3
                            font.pixelSize: Theme.px(12)
                            wrapMode: Text.Wrap
                        }
                        Label { text: T.entryTime(entryItem.entry, view.bench.now); color: Theme.t3; font.pixelSize: Theme.px(12) }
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
                            Label { text: entryItem.who; color: Theme.t2; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
                            Label {
                                text: T.entryTime(entryItem.entry, view.bench.now)
                                color: Theme.t3
                                font.pixelSize: Theme.px(12)
                                ToolTip.visible: atHover.hovered
                                ToolTip.delay: Theme.tipDelay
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
                                    font.pixelSize: Theme.px(12)
                                }
                                // The text as Markdown, its links as a reply's (a thread's id opens that thread here).
                                MarkdownText {
                                    Layout.fillWidth: true
                                    visible: entryItem.sent.text !== ""
                                    markdown: entryItem.sent.text
                                    knownIds: view.bench.knownIds
                                    folder: view.folder
                                    session: view.bench.session
                                    color: Theme.t1
                                    fontSize: Theme.px(13)
                                    onOpenThread: (id) => view.bench.openThread(id)
                                    onAnchorAt: (item, y) => timeline.go(item.mapToItem(timeline.contentItem, 0, y).y - 8)
                                    onSaid: (text) => view.bench.said(text)
                                }
                                SentFiles {
                                    Layout.fillWidth: true
                                    files: entryItem.sent.files
                                    // They went into the folder of the chat that got the message.
                                    onOpened: (name) => view.bench.session.openSent(view.summary.owner ?? view.bench.mainChat, name)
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
                                                Accessible.name: "Open image " + (entryPicture.index + 1) + " of " + entryItem.entry.images.length + " full size"
                                            }
                                            // As large as the window allows, as any picture opens: at 160 px a screenshot's words
                                            // could not be read.
                                            HoverHandler { enabled: entryPicture.ready; cursorShape: Qt.PointingHandCursor }
                                            TapHandler {
                                                enabled: entryPicture.ready
                                                onTapped: view.Window.window.showPicture({ url: entryPicture.url,
                                                    label: "Image " + (entryPicture.index + 1) + " of " + entryItem.entry.images.length })
                                            }
                                            Label {
                                                anchors.centerIn: parent
                                                visible: !entryPicture.ready
                                                text: entryPicture.url === null ? "Not found" : "Loading…"
                                                WaitProbe { name: "workbench: a picture"; screen: "workbench"; waiting: !entryPicture.ready && entryPicture.url !== null }
                                                color: Theme.t3
                                                font.pixelSize: Theme.px(12)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        Loader {
                            Layout.fillWidth: true
                            active: entryItem.entry.type === "question"
                            // It would still take the column's space.
                            visible: active
                            sourceComponent: ThreadAsk {
                                bench: view.bench
                                threadId: view.threadId
                                folder: view.folder
                                entry: entryItem.entry
                                ask: view.asks.get(entryItem.entry.id)
                            }
                        }
                        Loader {
                            Layout.fillWidth: true
                            Layout.topMargin: 2
                            active: entryItem.entry.quotes !== undefined
                            visible: active
                            sourceComponent: EntryQuotes {
                                quotes: entryItem.entry.quotes
                                onThreadWanted: (id, entry) => view.bench.openEntry(id, entry)
                                onChatWanted: (id) => view.Window.window.openChat(id, "")
                            }
                        }
                    }
                }
            }
        }

        BoxPill {
            objectName: "thread-waiting-away"
            Layout.alignment: Qt.AlignHCenter
            Layout.topMargin: 4
            Layout.bottomMargin: -2
            visible: view.away >= 0
            warns: true
            shape: view.awayAbove ? "arrow-up" : "arrow-down"
            text: T.questionsWait(view.waiting.questions)
            onClicked: timeline.show(view.away)
        }

        // —— The reply box ——
        ThreadBox {
            id: reply
            Layout.fillWidth: true
            Layout.margins: 8
            session: view.bench.session
            keptKey: view.replyKey
            to: view.summary === null ? "" : view.summary.owner ?? view.bench.mainChat
            menuOf: to !== "" && to === view.bench.here ? view.bench.chat : null
            label: "Write in the thread"
            placeholder: "Reply in the thread…"
            notSent: view.bench.threadProblem
            onWholeChanged: if (view.replyKey !== "") Boxes.keep(view.replyKey, whole)
            onGoing: (text, images, typed) => view.bench.reply(view.threadId, text.trim(), typed, images)
        }
    }
}
