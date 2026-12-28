import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import QtQuick.Dialogs
import app.omp.desktop
import "attach.mjs" as Attach
import "dashboard.mjs" as D
import "inchat.mjs" as Inchat
import "btw.mjs" as Btw
import "endroom.mjs" as EndRoom
import "keyed.mjs" as Keyed
import "keys.mjs" as KeyTable
import "sent.mjs" as Sent
import "threads.mjs" as T
import "triggers.mjs" as Triggers

// The chat open in the window: its rows as the web app draws them (`omp_core::view`, from the same rows as the web's
// `rows.ts`), in a column as wide as the web app's (760 px), and the message box under them. The list is kept in step
// with the rows by key, so a row keeps its place and height while a reply streams into it; it stays at the end while
// the reader is there, and stays put once they scroll up.
Rectangle {
    id: view
    required property var session
    /** The session whose window opens the files its links name: a log's own session has no window. */
    property var filesSession: session
    /** A Workbench thread's id in a reply was clicked: the window shows it in Workbench. */
    signal openThread(string id)
    /** `/btw` asked for a side panel (the Questions panel): the window shows it. */
    signal panelWanted(string name)
    /** How many questions of the chat's threads the person can answer, and that they want to, one at a time. */
    property int asked: 0
    signal questionsWanted()
    /** What omp keeps with the chat: its todos, its goal and its subagents. */
    readonly property var chatDetails: {
        try { return session.chatDetails === "" ? null : JSON.parse(session.chatDetails) } catch (error) { return null }
    }
    /** The Models dialog, at a role (the model menu's "Roles and models…"). */
    signal hubWanted(string role)
    /** A chat's proposed settings to review (`ProposalBlock`). */
    signal setupWanted(string text)
    /**
     * The palette's key was pressed in the message box: the window opens or shuts the palette. Qt's text area takes
     * Ctrl+K as its own (delete to the end of the line) before the window's shortcut sees it.
     */
    signal paletteWanted()
    /** Every thread's id, for linking ids written in replies (`T.linkThreadIds`), from the session that follows them. */
    property string threadIds: session.threadIds
    readonly property var knownIds: T.knownIds(threadIds)
    /** The open chat's folder, which its file links open in (the window knows it from the chat list). */
    property string chatFolder: ""
    /**
     * A transcript only, as `HelperView` shows a helper's log (the web's `TranscriptList` with read-only actions): no
     * message box, no new chat's first screen, none of the chat's keys.
     */
    property bool readOnly: false
    /** The words of the band at the transcript's beginning. */
    property string beginning: "Beginning of the chat"
    /** The line above the box and the toast (`session.chatStatus`), or null. */
    readonly property var status: {
        try {
            return session.chatStatus === "" ? null : JSON.parse(session.chatStatus)
        } catch (error) {
            return null
        }
    }
    readonly property bool paused: status !== null && status.pausedAt !== null && status.pausedAt !== undefined
    // Plan mode as omp offers it for this chat (the box's chip), for the palette's row.
    readonly property var planStatus: planChip.status
    /** Messages sent while the chat is paused: they wait, and the paused line counts them. */
    property var heldMessages: []
    readonly property var inChatProposal: {
        try { return session.proposal === "" ? null : JSON.parse(session.proposal) } catch (error) { return null }
    }
    readonly property var extensionWidgets: {
        try { return JSON.parse(session.widgets || "[]") } catch (error) { return [] }
    }
    onPausedChanged: if (!paused) heldMessages = []

    // A `#section` link: the transcript lets go of the end and brings that heading to the top.
    function reveal(item, y) {
        transcript.follow = false
        const top = item.mapToItem(transcript.contentItem, 0, y).y - 8
        transcript.contentY = Math.max(transcript.originY,
            Math.min(top, transcript.originY + transcript.contentHeight - transcript.height))
    }
    // What a link that cannot open says, at the foot of the transcript for five seconds (the web's notice).
    property string linkSaid: ""
    /** The palette's Add a secret…: the dialog, its placeholder going into the box. */
    function openSecret() { messageBox.addSecret() }
    function say(text) {
        linkSaid = text
        linkSaidFor.restart()
    }

    Timer { id: linkSaidFor; interval: 5000; onTriggered: view.linkSaid = "" }
    // Text put into the box at its caret (Files' Mention in chat).
    function insertText(text) { messageBox.insert(text) }
    /** The message box's text field, and the references it keeps whole. */
    readonly property alias box: messageBox.area
    readonly property alias pointers: messageBox.pointers

    // The frame around the windows draws their surface and edge (`main` in the web's App).
    color: "transparent"

    readonly property int column: Theme.column
    /** When the chat began (its first entry), once the window reaches its beginning; "" before. */
    property string firstBegan: ""
    /** The open failure's notice put away with ×, until another chat opens. */
    property bool failureDismissed: false
    Connections {
        target: view.session
        function onChatIdChanged() { view.failureDismissed = false; view.heights = ({}); view.barTopsStale = true }
    }
    // The tool cards a click opened or folded, by call id: kept here, as a streaming row rebuilds its cards. Any other
    // card follows the chat's last Alt+O (`foldTools`, its `epoch` counting them; none yet, folded), as the web's
    // `FoldContext`.
    property var openCalls: ({})
    property var foldTools: ({ open: false, epoch: 0 })
    function callOpen(id) {
        return openCalls[id] !== undefined ? openCalls[id] : foldTools.epoch > 0 && foldTools.open
    }
    /** A task's card links the helpers the chat has, old ones that were not read too; one opens in the chat's place. */
    function hasAgent(id) {
        return chatDetails !== null && (chatDetails.agentsUnread > 0 || (chatDetails.agents || []).some((agent) => agent.id === id))
    }
    function openAgent(id) {
        Window.window.openAgentOfChat(id)
    }
    function toggleCall(id) {
        const next = Object.assign({}, openCalls)
        next[id] = !callOpen(id)
        openCalls = next
    }
    function foldAllTools() {
        openCalls = ({})
        foldTools = ({ open: !foldTools.open, epoch: foldTools.epoch + 1 })
    }
    // A reply's thinking, the same way: what a click opened or folded, by row key, else the chat's last Alt+T.
    property var openThinking: ({})
    property var foldThinking: ({ open: false, epoch: 0 })
    function thinkingOpen(key) {
        return openThinking[key] !== undefined ? openThinking[key] : foldThinking.epoch > 0 && foldThinking.open
    }
    function toggleThinking(key) {
        const next = Object.assign({}, openThinking)
        next[key] = !thinkingOpen(key)
        openThinking = next
    }
    function foldAllThinking() {
        openThinking = ({})
        foldThinking = ({ open: !foldThinking.open, epoch: foldThinking.epoch + 1 })
    }
    // When each running call first printed something, by call id: its card shows that a while later (`ToolView`), and is
    // drawn anew whenever its row changes, so the time is kept here.
    property var partialSeen: ({})
    function partialSince(id) {
        if (partialSeen[id] === undefined)
            partialSeen[id] = Date.now()
        return partialSeen[id]
    }
    // The chat's keys from the web app's table (`keys.mjs`): every tool card, every thinking block, omp's questions.
    /** A key of the table ran its action here: the window passes it to a tour waiting for it (`main.qml` keyUsed). */
    signal keyUsed(string key)
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("foldTools").hotkey)
        enabled: !view.readOnly
        onActivated: { view.foldAllTools(); view.keyUsed("foldTools") }
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("foldThinking").hotkey)
        enabled: !view.readOnly
        onActivated: { view.foldAllThinking(); view.keyUsed("foldThinking") }
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("askHide").hotkey)
        enabled: askCard.visible && askCard.canHide
        onActivated: askCard.toggleHidden()
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("nextRole").hotkey)
        enabled: view.session.chatId !== ""
        onActivated: { view.session.cycleRole("forward"); roleTrack.show(); view.keyUsed("nextRole") }
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("previousRole").hotkey)
        enabled: view.session.chatId !== ""
        onActivated: { view.session.cycleRole("backward"); roleTrack.show(); view.keyUsed("previousRole") }
    }
    // What omp waits on (the session's dialogs), the one being answered, and a tool's approval when that is first.
    readonly property var asks: {
        try {
            return JSON.parse(session.asks || "[]")
        } catch (error) {
            return []
        }
    }
    property string answering: ""
    readonly property var approval: asks.length > 0 && asks[0].method === "ui.approve" ? asks[0] : null
    // An Edit runs: no other Edit until its text is back in the box (or it failed).
    property bool editing: false
    // What the box holds besides its text (`session.attachments`): pictures that go with the next message, named in the
    // text by their markers, and files in the chat's folder or on their way there.
    readonly property var held: {
        try {
            return JSON.parse(session.attachments)
        } catch (error) {
            return { pictures: [], files: [] }
        }
    }
    readonly property bool holding: held.pictures.length > 0 || held.files.length > 0
    readonly property bool uploading: held.files.some((file) => file.progress !== null)
    /** The chat is still opening: a message goes at once (the session holds it), a command or a shell run waits here. */
    readonly property bool starting: view.session.chatState === "opening"
    // Send pressed while a file uploads, or on a command while the chat opens: it goes once that is over, as the web box
    // holds it.
    property bool waitingToSend: false
    // ...as a follow-up (Ctrl+Enter) or not.
    property bool waitingFollowUp: false
    // Once what changed has been taken in by everything: sent from within that change, what the box holds changed again
    // under it, and a file sent with Enter while it was uploading stayed in the box.
    onUploadingChanged: Qt.callLater(sendWaiting)
    onStartingChanged: Qt.callLater(sendWaiting)
    function sendWaiting() {
        if (waitingToSend && !uploading && !starting) sendMessage(waitingFollowUp)
    }
    readonly property string waitingWords: starting ? "Sends once the chat is open" : "Sends once the files are uploaded"
    // What waits for the reply: the steering messages omp has queued, its follow-ups, then those on their way there
    // (`session.queue`: `{message, queue, notice, pictures, going}` each).
    readonly property var queuedRows: session && session.queue !== "" ? JSON.parse(session.queue) : []
    /** Takes a waiting message back into the box; one still on its way as soon as omp has it. */
    function takeQueued(row) { session.takeQueued(row.message, row.queue) }
    // What the box itself says went wrong (a file too large), over the chat's problem.
    property string boxProblem: ""
    /** Why the last read of older messages failed; it stands at the top of them, not over the box. */
    property string olderProblem: ""
    /** What went wrong, on a line of its own over the box until the next letter typed. */
    readonly property string problem: boxProblem !== "" ? boxProblem
        : session.chatState === "open" && session.chatProblem !== olderProblem ? session.chatProblem : ""
    /** Messages come back into the box: what was said of them stands. */
    property bool givingBack: false
    /** A message just went: its button is not Stop yet, so a second click or Enter does not stop the reply asked for. */
    readonly property bool justSent: justSentFor.running
    Timer { id: justSentFor; interval: 800 }
    // A `/btw` question on its way, as the box held it when sent: once omp took it, only that leaves the box.
    property string btwSent: ""
    Connections {
        target: view.session
        function onBtwAsked(fromBox, problem) {
            if (!fromBox) return
            const sent = view.btwSent
            view.btwSent = ""
            // Another chat opened since: its box holds none of it.
            if (sent === "") return
            if (problem !== "") {
                view.boxProblem = "Not asked: " + problem
                return
            }
            const now = box.text
            box.text = now === sent ? "" : now.indexOf(sent) === 0 ? now.slice(sent.length).replace(/^\s+/, "") : now
            view.panelWanted("questions")
        }
    }
    // The box takes a text that is not typed (a chat's kept text, another window's): not written back as typing. A kept
    // text holds each mention as its link, and the box shows its label.
    property bool settingDraft: false
    function setBox(text) {
        const shown = pointers.learn({ text: text, caret: text.length })
        settingDraft = true
        box.text = shown.text
        box.cursorPosition = shown.caret
        settingDraft = false
    }

    // What you sent, oldest first: Up on the box's first row goes back through it, Down on its last row forward, back to
    // what was typed, as omp's history and the web's box (`browse` in Composer.tsx). Only what was typed comes back: a
    // message's files and what an app added stay where they are.
    property var browsing: null
    property bool browsingSets: false
    function sentHistory() {
        const sent = []
        for (const json of view.heldJsons) {
            const row = JSON.parse(json)
            // A long message is here without its rest (`more`): not something to send again from the box.
            if (row.kind !== "user" || (row.more ?? 0) > 0) continue
            const text = Sent.readSent(row.markdown ?? "", Attach.splitAttached).text
            if (text.trim() !== "") sent.push(text)
        }
        return sent
    }
    function browse(step) {
        if (box.selectionStart !== box.selectionEnd) return false
        const row = box.positionToRectangle(box.cursorPosition).y
        const edge = box.positionToRectangle(step < 0 ? 0 : box.length).y
        if (row !== edge) return false
        const history = sentHistory()
        if (browsing === null && (step > 0 || history.length === 0)) return false
        const kept = browsing !== null ? browsing.kept : box.text
        const index = (browsing !== null ? browsing.index : history.length) + step
        if (index < 0) return true
        const next = index >= history.length ? kept : history[index]
        browsing = index >= history.length ? null : { index: index, kept: kept }
        browsingSets = true
        box.text = next
        box.cursorPosition = next.length
        browsingSets = false
        return true
    }

    // Takes files by path (picked, dropped or copied): pictures go in at the caret as their markers, others upload.
    function attachPaths(paths) {
        if (paths.length > 0) took(session.attachPaths(JSON.stringify(paths)))
    }
    // What the session took: the new pictures' markers at the caret, and the files left out for their size.
    function took(answer) {
        if (answer === "") return false
        const result = JSON.parse(answer)
        view.boxProblem = result.tooLarge.length > 0 ? Attach.tooLargeText(result.tooLarge[0].name, result.tooLarge[0].size) : ""
        messageBox.nameAdded(result.added)
        return true
    }
    /** Something was written in the box, or put into it. */
    function boxWritten() {
        if (!settingDraft) {
            // Kept as typed, per chat (`draftChanged`), so nothing typed is lost or goes to another chat.
            session.draftChanged(pointers.expanded(box.text))
        }
        if (!settingDraft && !givingBack && problem !== "") {
            boxProblem = ""
            session.chatProblem = ""
        }
        // Typing leaves the history where it is.
        if (!browsingSets) browsing = null
    }
    /**
     * The chat's own keys in its box: a paused chat goes on with Enter, Esc or Space in the empty box, as in omp; Ctrl+K the
     * palette (`keys.mjs` "palette"); Ctrl+Enter and Esc answer the tool omp asks about (once, or no; Esc never stops omp's
     * reply: a stray Esc stopped chats); Shift+Tab the next thinking level; Alt+R omp's /retry of a failed turn; Alt+Up the
     * last of the person's own waiting messages back into the box; Up and Down on the first and last row what was sent.
     */
    function boxKey(event, press) {
        const bare = !press.ctrl && !press.alt && !press.shift
        const key = event.key
        if (paused && !messageBox.filled && (press.enter || (box.text === "" && bare && (key === Qt.Key_Escape || key === Qt.Key_Space)))) {
            session.resumeChat()
        } else if (key === Qt.Key_K && press.ctrl && !press.alt && !press.shift) {
            paletteWanted()
        } else if (press.enter && press.ctrl && approval !== null) {
            askCard.answered("once")
        } else if (key === Qt.Key_Escape && approval !== null) {
            askCard.answered("deny")
        } else if (key === Qt.Key_Backtab && !press.ctrl && !press.alt) {
            session.cycleThinking()
        } else if (key === Qt.Key_R && press.alt && !press.ctrl && !press.shift && !session.working && session.chatId !== "") {
            session.send("/retry", false)
        } else if (key === Qt.Key_Up && press.alt && !press.ctrl && !press.shift && queuedRows.length > 0) {
            const mine = queuedRows.filter((row) => row.notice === null)
            if (mine.length > 0) takeQueued(mine[mine.length - 1])
        } else if ((key === Qt.Key_Up || key === Qt.Key_Down) && bare) {
            return browse(key === Qt.Key_Up ? -1 : 1)
        } else return false
        return true
    }
    // omp's `!` (bash) or `$` (Python) run while the box starts with one: the badge says which (`triggers.mjs`).
    readonly property var shell: Triggers.shellRun(box.text)

    // Sends the box: only the pictures its text still names go, numbered 1..K; its files as a paragraph after the text.
    // A `!` or `$` run goes to omp's shell instead, in an open chat (an empty one does nothing, as on the web). With
    // `followUp` (Ctrl+Enter) it waits behind omp's reply instead of steering it.
    function sendMessage(followUp) {
        const behind = followUp === true
        view.boxProblem = ""
        view.waitingToSend = false
        // omp's `/pause` (it takes no arguments and ignores any), caught here, so a chat that works does not get it as
        // a steer.
        if (/^\/pause(?:\s|$)/.test(box.text.trim()) && view.session.chatId !== "") {
            box.text = ""
            view.session.pauseChat()
            return
        }
        // omp's `/btw`: a side question, answered beside the chat on the Questions panel; `/btw` alone opens the panel.
        const aside = Btw.btwQuestion(box.text)
        if (aside !== null && view.session.chatId !== "") {
            if (aside === "") {
                box.text = ""
                view.panelWanted("questions")
            } else if (view.btwSent === "") {
                view.btwSent = box.text
                view.session.askBtw(pointers.expanded(aside), "")
            }
            return
        }
        const run = Triggers.shellRun(box.text)
        if (run !== null && run.input === "") return
        if (view.starting && (run !== null || /^\s*\//.test(box.text))) {
            view.waitingToSend = true
            view.waitingFollowUp = behind
            return
        }
        if (run !== null && view.session.chatId === "") return
        if (run !== null) {
            view.session.runShell(run.method === "python", run.input, run.excludeFromContext)
        } else if (!view.holding) {
            view.session.send(pointers.expanded(box.text), behind)
        } else {
            view.boxProblem = Attach.notUploaded(view.held.files)
            if (view.boxProblem !== "") return
            if (view.uploading) {
                view.waitingToSend = true
                view.waitingFollowUp = behind
                return
            }
            const compacted = Attach.compactImageMarkers(box.text.trim(), view.held.pictures.length)
            const files = view.held.files.map((file) => ({ name: file.name, size: file.size }))
            view.session.sendWith(Attach.withAttached(pointers.expanded(compacted.text), files), JSON.stringify(compacted.keep), behind)
        }
        if (view.paused && run === null) view.heldMessages = view.heldMessages.concat([box.text])
        box.text = ""
        justSentFor.restart()
        transcript.follow = true
    }

    // The clipboard, through a text field of its own (Qt Quick has no clipboard type).
    TextEdit { id: clipboard; visible: false }

    // The web app's keys for the box's controls: Alt+P opens the model menu, Alt+Shift+P turns plan mode on or off.
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("model").hotkey)
        enabled: view.session.chatId !== ""
        onActivated: { modelChip.clicked(); view.keyUsed("model") }
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("planMode").hotkey)
        enabled: planChip.status !== null && planChip.status.available === true
        onActivated: { view.session.setPlanMode(!planChip.status.enabled); view.keyUsed("planMode") }
    }
    function copyText(text) {
        clipboard.text = text
        clipboard.selectAll()
        clipboard.copy()
        clipboard.text = ""
    }

    /** What a row shows, in the middle of its room. */
    component RowBody: Loader {
        readonly property bool goesInParts: true // its end, by `TakeDown` (cpp/pace.cpp)
        property string json: "{}"
        readonly property var row: JSON.parse(json)
        x: parent ? (parent.width - width) / 2 : 0
        y: 10
        width: Math.min(view.column, transcript.width - 32)
        sourceComponent: {
            switch (row.kind) {
            case "user": return userRow
            case "assistant": return assistantRow
            case "group": return groupRow
            case "tools": return toolsRow
            case "working": return workingRow
            case "shell": return shellRow
            case "failure": return row.signedOut ? signedOutRow : failureRow
            case "notice": return row.signedOut ? signedOutRow : noticeRow
            case "custom": return customRow
            case "divider": return dividerRow
            case "marker": return dividerRow
            default: return lineRow
            }
        }
    }

    ListModel { id: rowsModel }
    // What `rowsModel` holds, row by row: each key and JSON, read here rather than with the model's `get`, which builds
    // an object on each call (three a row on each change, and one a row for the bar's tops after it).
    property var heldKeys: []
    property var heldJsons: []
    // The rows that wait to go in above those, and under them: of a chat just opened, older ones just read, or long new
    // ones. Some go in in each turn of the event loop, the nearest first (`fillUp`), each with its body made before
    // (`ready`): the list would make it in one go, which held a wide window still for 0.3 s.
    property var above: []
    property var below: []
    /** The place a chat just opened is read at (`places`), until its rows fill the view there. */
    property var placing: null
    /** The view of a chat just opened is not full yet. */
    property bool filling: false
    /** The band over the first message has its room: set by what puts rows in, as a binding on the list's own count ran in
     *  a circle now and then (the list counts while it makes room for the band). */
    property bool banded: false

    // The rows (`[key, JSON]` each, `rows_json`), kept by key: a row whose JSON changed is set in place, a new key
    // inserted, a gone one removed. A key the list does not hold yet is inserted without a search, so a window of older
    // rows goes in front in one pass. Only strings are compared: no row is parsed or written out again here.
    function sync(text) {
        const started = Date.now()
        let rows = []
        try {
            rows = JSON.parse(text || "[]")
        } catch (error) {
            rows = []
        }
        let began = ""
        if (rows.length > 0) {
            try {
                const first = JSON.parse(rows[0][1])
                began = first.began ? String(first.began) : ""
            } catch (error) {
                began = ""
            }
        }
        view.firstBegan = began
        view.barTopsStale = true
        const keys = view.heldKeys
        const jsons = view.heldJsons
        // What stands above the first row that is in goes in by itself (`fillUp`), and so does what stands under the last one
        // while a place in the chat fills, or when it is long. By the first and the last that stay: a chat shown from its file
        // begins with other rows once its omp has it open, and all before those that stayed went in at once (0.8 s).
        const held = new Set(keys)
        const first = rows.findIndex((row) => held.has(row[0]))
        const start = first > 0 ? first - Keyed.inPlace(rows.slice(0, first), keys.indexOf(rows[first][0])) : 0
        view.above = rows.slice(0, start)
        if (start > 0) rows = rows.slice(start)
        let last = rows.length - 1
        while (last >= 0 && !held.has(rows[last][0])) last -= 1
        const after = last >= 0 ? rows.slice(last + 1) : []
        view.below = view.below.length > 0 || Keyed.takeLong(after) ? after : []
        if (view.below.length > 0) rows = rows.slice(0, last + 1)
        if (view.above.length + view.below.length > 0) fillSoon.start()
        // A chat just opened (or another in its place).
        const fresh = rows.length > 0 && !rows.some((row) => held.has(row[0]))
        const firstBefore = keys.length > 0 ? keys[0] : null
        const anchor = transcript.follow || fresh ? null : onScreen()
        if (fresh) {
            dropSpares([])
            view.moved = false
            // It begins with the row that was read when it was left, else with its last one; one that has room in the
            // view with its first. (A row it no longer holds: it opens at its end.)
            const wanted = placeWanted ?? placing
            const read = wanted === null ? -1 : rows.findIndex((row) => row[0] === wanted.key)
            view.placing = read >= 0 ? wanted : null
            placeWanted = null
            if (read >= 0) transcript.follow = false
            transcript.endsAnew()
            const from = fits(rows) ? 0 : read >= 0 ? read : rows.length
            view.above = rows.slice(0, from)
            view.below = rows.slice(from)
            view.filling = true
            keys.length = 0
            rowsModel.clear()
            jsons.length = 0
            rows = []
            // Not while this view is being made itself.
            if (standing) fillUp()
            else fillSoon.start()
        }
        for (let at = 0; !fresh && at < rows.length; at++) {
            const key = rows[at][0]
            const json = rows[at][1]
            if (at < keys.length && keys[at] === key) {
                if (jsons[at] !== json) {
                    rowsModel.set(at, { key: key, json: json })
                    jsons[at] = json
                }
                continue
            }
            const found = held.has(key) ? keys.indexOf(key, at + 1) : -1
            if (found >= 0) {
                rowsModel.remove(at, found - at)
                keys.splice(at, found - at)
                jsons.splice(at, found - at)
                if (jsons[at] !== json) {
                    rowsModel.set(at, { key: key, json: json })
                    jsons[at] = json
                }
            } else {
                rowsModel.insert(at, { key: key, json: json })
                keys.splice(at, 0, key)
                jsons.splice(at, 0, json)
            }
        }
        if (!fresh && keys.length > rows.length) {
            rowsModel.remove(rows.length, keys.length - rows.length)
            keys.length = rows.length
            jsons.length = rows.length
        }
        view.banded = keys.length > 0 && !view.filling
        // Older rows went in front while the reader is up in the chat: the row they were reading stays where it was
        // (at the very top the list itself would show the new rows and push it down).
        if (anchor !== null && firstBefore !== null && keys.length > 0 && keys[0] !== firstBefore)
            putBack(anchor)
        // A slow pass shows in the app's log (sent to the server with the other probe lines).
        const took = Date.now() - started
        if (took > 100) console.info("probe chat-sync " + JSON.stringify({ ms: took, rows: rows.length, fresh: fresh }))
    }
    /** Whether all of `rows` have room in the view, by the heights known. */
    function fits(rows) {
        return rows.reduce((tall, row) => tall + (heights[row[0]] ?? 60), 0) < transcript.height
    }
    /** How far the rows that are in go on under the view; less than nothing while they do not fill it. */
    function under() { return transcript.originY + transcript.contentHeight - transcript.contentY - transcript.height }
    // A row's body made ahead of it (`body`), the row it is for, and whether it is `whole`. Plain values: a row looks for its
    // body in a binding, which must not run again as the body goes on.
    readonly property var hand: ({ body: null, key: "", json: "", whole: false })
    Component { id: bodyMaker; RowBody { asynchronous: true } }
    Item { id: bench; visible: false; width: transcript.width }
    /** Whether the body of `row` is whole; it is made for what is left of this turn's room, until `end`. */
    function ready(row, end) {
        if (hand.body === null || hand.key !== row[0] || hand.json !== row[1]) {
            if (hand.body !== null) hand.body.destroy()
            hand.key = row[0]
            hand.json = row[1]
            hand.whole = false
            hand.body = bodyMaker.createObject(bench, { json: row[1] })
        }
        if (hand.body.status === Loader.Loading) Pace.build(view, Math.max(1, end - Date.now()))
        hand.whole = hand.body.status !== Loader.Loading
        if (hand.whole) Pace.settle(hand.body)
        return hand.whole
    }
    function takeMade(key) {
        const spare = spares[key]
        if (spare !== undefined) {
            delete spares[key]
            // The reader is faster: the rest of it now.
            if (!spare.whole) {
                spare.body.asynchronous = false
                Pace.settle(spare.body)
            }
            return spare.body
        }
        if (hand.body === null || !hand.whole || hand.key !== key) return null
        const body = hand.body
        hand.body = null
        return body
    }
    // The bodies of the next rows on the way the reader goes, by key (`{ body, whole }`), made ahead of the list. What it
    // makes itself it makes in one go, 0.2 s for a long reply: the rows' components belong to this view, and Qt makes a
    // `Loader` in parts with the row around it only when its component belongs to that row. Plain values, as `hand`.
    readonly property var spares: ({})
    /** How many of the list's rows have each key: one taken down may still be there. */
    readonly property var live: ({})
    property bool goesUp: true
    /** The reader has moved in this chat: one only looked at makes nothing ahead. */
    property bool moved: false
    /** The body of a row the list lets go, for a moment: it lets a row go that it makes again in the same turn. */
    function keepMade(key, body) {
        if (!heldKeys.includes(key) || spares[key] !== undefined) return body.destroy()
        body.parent = bench
        body.json = body.json
        spares[key] = { body: body, whole: true }
        keptSoon.restart()
    }
    Timer { id: keptSoon; interval: 500; onTriggered: view.moved ? view.makeSpares() : view.dropSpares([]) }
    function dropSpares(kept) {
        for (const key of Object.keys(spares)) {
            if (kept.includes(key)) continue
            spares[key].body.destroy()
            delete spares[key]
        }
    }
    function makeSpares() {
        // Those that wait to go in at all are first (`fillUp`).
        const at = !moved || filling || above.length + below.length > 0 ? null : onScreen()
        if (at === null) return
        const step = goesUp ? -1 : 1
        let next = heldKeys.indexOf(at.key)
        while (live[heldKeys[next]] > 0) next += step
        const wanted = [0, 1, 2, 3].map((more) => next + more * step).filter((index) => heldKeys[index] !== undefined)
        dropSpares(wanted.map((index) => heldKeys[index]))
        const missing = wanted.filter((index) => spares[heldKeys[index]]?.whole !== true)
        if (missing.length === 0) return
        const room = Pace.room(view, 40)
        // Little of each frame while the reader scrolls.
        const end = Date.now() + (Motion.scrolling ? Math.min(room, 12) : room)
        while (room > 0 && missing.length > 0 && Date.now() < end) {
            const key = heldKeys[missing[0]]
            const spare = spares[key] ?? { body: bodyMaker.createObject(bench, { json: heldJsons[missing[0]] }), whole: false }
            spares[key] = spare
            if (spare.body.status === Loader.Loading) Pace.build(view, Math.max(1, end - Date.now()))
            // Taken meanwhile by the list, or still not whole.
            if (spares[key] !== spare || spare.body.status === Loader.Loading) break
            Pace.settle(spare.body)
            spare.whole = true
            missing.shift()
        }
        if (missing.length > 0) spareSoon.start()
    }
    Timer { id: spareSoon; interval: 1; onTriggered: view.makeSpares() }
    /** The next rows around those that are in, for up to 40 ms: first what the view shows, then those above it, then those under
     *  it; all that are left on a side once they are too far from the view for the list to build them at once. */
    function fillUp() {
        const room = Pace.room(view, 40)
        if (room === 0) return fillSoon.start()
        const end = Date.now() + room
        // A reader up in the chat stays at the row they read.
        const anchor = placing !== null ? placing
            : transcript.follow || above.length + below.length === 0 ? null : onScreen()
        if (placing !== null) putBack(placing)
        const items = (rows) => rows.map((row) => ({ key: row[0], json: row[1] }))
        while (above.length + below.length > 0 && Date.now() < end) {
            const left = under()
            if (below.length > 0 && (left < 0 || above.length === 0 || transcript.follow)) {
                const rows = below.slice(0, left > transcript.cacheBuffer ? below.length : 1)
                if (rows.length === 1 && !ready(rows[0], end)) break
                below = below.slice(rows.length)
                rowsModel.append(items(rows))
                heldKeys.push(...rows.map((row) => row[0]))
                heldJsons.push(...rows.map((row) => row[1]))
            } else {
                const far = transcript.follow ? transcript.contentHeight - transcript.height : transcript.contentY - transcript.originY
                const many = far > transcript.cacheBuffer
                // At the end first, where the reader is, not under the margin a chat fills up with.
                if (many && transcript.follow) {
                    foot()
                    transcript.positionViewAtEnd()
                }
                // All of them only over a row that is above the view already. Put in right over the one at its top, they
                // push that one down: a long reply went out of the list's reach and was made again whole, 0.7 s.
                const over = many && transcript.indexAt(transcript.width / 2, transcript.contentY + 1) > 0
                const rows = above.slice(over ? 0 : above.length - 1)
                if (rows.length === 1 && !ready(rows[0], end)) break
                above = above.slice(0, above.length - rows.length)
                rowsModel.insert(0, items(rows))
                heldKeys.unshift(...rows.map((row) => row[0]))
                heldJsons.unshift(...rows.map((row) => row[1]))
            }
            transcript.forceLayout()
            if (anchor !== null) putBack(anchor)
        }
        barTopsStale = true
        const full = rowsModel.count > 0 && (placing !== null ? under() >= 0 : transcript.contentHeight >= transcript.height)
        if (above.length + below.length === 0 || full) filling = false
        banded = rowsModel.count > 0 && !filling
        foot()
        if (anchor !== null) putBack(anchor)
        if (placing !== null && !filling) {
            transcript.readAt = placing
            placing = null
        }
        if (above.length + below.length > 0) fillSoon.start()
        else aboveNow.start()
    }
    // While a chat just opened at its end is put in from there up, what is in stands at the foot of the view.
    function foot() {
        transcript.forceLayout()
        transcript.topMargin = filling && transcript.follow && above.length > 0
            ? Math.max(0, transcript.height - transcript.contentHeight - transcript.bottomMargin) : 0
    }
    Timer { id: fillSoon; interval: 1; onTriggered: view.fillUp() }
    // All that was read is in: the next older messages, if the view still nears the top.
    Timer { id: aboveNow; interval: 1; onTriggered: transcript.askAbove() }
    // Each chat's reading place while another is shown (`onScreen`'s anchor; none for a chat read at its end), and the
    // one the chat being opened goes back to.
    property var places: ({})
    property string placeChat: ""
    property var placeWanted: null

    // The first row on screen, by key, how far its top is from the view's top, and how much of it is above the view (a
    // share of its height: a long reply is one row, and a resize wraps its own text again too).
    function onScreen() {
        for (let y = transcript.contentY; y < transcript.contentY + transcript.height; y += 8) {
            const index = transcript.indexAt(transcript.width / 2, y)
            if (index < 0) continue
            const item = transcript.itemAtIndex(index)
            const offset = item ? item.y - transcript.contentY : 0
            const above = item && offset < 0 && item.height > 0 ? -offset / item.height : 0
            return { key: view.heldKeys[index], offset: offset, above: above }
        }
        return null
    }

    // The row back where it was: the same offset, or (`byShare`, after a resize) the same share of it above the view.
    function putBack(anchor, byShare) {
        const index = view.heldKeys.indexOf(anchor.key)
        if (index < 0) return
        transcript.forceLayout()
        // By the list's own way only one it has not made: that puts the row's top at the view's first. For a row read far
        // down in it the list then let go of the rows under it and made them again, up to 0.5 s, each time.
        if (transcript.itemAtIndex(index) === null) transcript.positionViewAtIndex(index, ListView.Beginning)
        const item = transcript.itemAtIndex(index)
        if (item === null) return
        const y = item.y + (byShare && anchor.above > 0 ? anchor.above * item.height : -anchor.offset)
        const least = transcript.originY - transcript.topMargin
        const most = Math.max(least, transcript.originY + transcript.contentHeight + transcript.bottomMargin - transcript.height)
        transcript.contentY = Math.max(least, Math.min(most, y))
    }
    // The row read before a width change, back where it was (`transcript.onWidthChanged`).
    function putRewrapped() {
        if (transcript.rewrapping && transcript.rewrapAnchor !== null)
            putBack(transcript.rewrapAnchor, true)
    }

    // The scroll bar from each row's measured height, not ListView's estimate: ListView guesses the rows it has not
    // built from the average of those it has, so beside one 240-line reply the bar's scale changed under the pointer
    // and a drag down took the view up (live test, round 6). Heights are kept by row key once a row has been built;
    // the others take the known ones' average. `barTops` is each row's top from the first, ending with their sum.
    property var heights: ({})
    property var barTops: [0]
    property bool barTopsStale: true
    function measured(key, height) {
        if (height <= 0 || heights[key] === height) return
        heights[key] = height
        barTopsStale = true
        placeBarSoon.restart()
    }
    // The bar placed and the read row put back on the next turn of the event loop, by timers the view owns: a call
    // queued with Qt.callLater ran after a view was torn down ("readTops is not a function", round 7).
    Timer { id: placeBarSoon; interval: 0; onTriggered: view.placeBar() }
    Timer { id: rewrapSoon; interval: 0; onTriggered: view.putRewrapped() }
    function readTops() {
        if (!barTopsStale && barTops.length === rowsModel.count + 1) return barTops
        const keys = []
        let known = 0
        let measuredRows = 0
        for (const key of view.heldKeys) {
            keys.push(key)
            if (heights[key] !== undefined) { known += heights[key]; measuredRows += 1 }
        }
        const guess = measuredRows > 0 ? known / measuredRows : 80
        const tops = [0]
        for (let index = 0; index < keys.length; index++)
            tops.push(tops[index] + (heights[keys[index]] === undefined ? guess : heights[keys[index]]))
        barTops = tops
        barTopsStale = false
        return tops
    }
    // The list's own room besides the rows: its header (the band at the top) and footer, and the margin under them.
    function barHead() { return transcript.headerItem ? transcript.headerItem.height : 0 }
    function barWhole(tops) {
        return barHead() + tops[tops.length - 1] + (transcript.footerItem ? transcript.footerItem.height : 0) + transcript.bottomMargin
    }
    // The bar's size and place for what is on screen: the first row's top plus how far the view is into it.
    function placeBar() {
        if (bar.pressed) return
        const tops = readTops()
        const whole = barWhole(tops)
        const size = whole > 0 ? Math.min(1, transcript.height / whole) : 1
        let from = transcript.contentY - transcript.originY
        if (transcript.atYEnd) {
            from = whole - transcript.height
        } else {
            for (let y = transcript.contentY; y < transcript.contentY + transcript.height; y += 8) {
                const index = transcript.indexAt(transcript.width / 2, y)
                if (index < 0) continue
                const item = transcript.itemAtIndex(index)
                from = barHead() + tops[index] + (item ? transcript.contentY - item.y : 0)
                break
            }
        }
        bar.size = size
        bar.position = whole > 0 ? Math.max(0, Math.min(1 - size, from / whole)) : 0
    }
    // A press or drag on the bar: the row and offset its share of the whole names, or the top or the end.
    function scrollToShare(share) {
        const tops = readTops()
        const whole = barWhole(tops)
        const target = share * whole - barHead()
        if (rowsModel.count === 0 || share * whole + transcript.height >= whole - 1) {
            transcript.positionViewAtEnd()
            return
        }
        if (target <= 0) {
            transcript.positionViewAtBeginning()
            return
        }
        let index = 0
        while (index + 1 < rowsModel.count && tops[index + 1] <= target) index += 1
        transcript.positionViewAtIndex(index, ListView.Beginning)
        const item = transcript.itemAtIndex(index)
        if (item) transcript.contentY = item.y + (target - tops[index])
    }

    /** Another chat, or another log, shows from here on: at the place it was left at, else at its end. */
    function showPlaceOf(id) {
        if (placeChat !== "") places[placeChat] = transcript.follow ? null : placing ?? transcript.readAt
        placeChat = id
        placeWanted = places[id] || null
        placing = null
        transcript.readAt = null
        transcript.follow = true
    }

    Connections {
        target: view.session
        function onTranscriptChanged() { view.rowsCame() }
        function onChatIdChanged() {
            // The chat left keeps its reading place, and the one shown comes back to its own, as the web's keep theirs:
            // a chat switched away from and back to opened at its end (live test, round 7).
            // The new chat in front got its id: what waits in its box for it to open still waits.
            const named = view.placeChat === "" && view.session.fresh
            view.showPlaceOf(view.session.chatId)
            if (!named) view.waitingToSend = false
            view.boxProblem = ""
            // One that opens under one of its helpers leaves the keys there.
            if (view.visible && !view.keysTaken(named)) box.forceActiveFocus()
        }
        // An answer taken (its card went) or refused (the problem says why): the card can be answered again.
        function onAsksChanged() { view.answering = "" }
        function onChatProblemChanged() {
            view.answering = ""
            view.editing = false
            if (view.session.chatProblem.indexOf("Older messages:") === 0) view.olderProblem = view.session.chatProblem
        }
        // The box is a chat's own: it empties when another chat opens, then takes that chat's kept text, unless something
        // was typed first; a text another window saved, sent or cleared comes in while the box still shows the old one.
        function onChatSwitched() {
            messageBox.moveOn()
            view.setBox("")
            pointers.links = ({})
            // What was asked in the chat left is not awaited here.
            view.editing = false
            view.btwSent = ""
            view.olderProblem = ""
        }
        function onDraftLoaded(text) {
            if (box.text === "") view.setBox(text)
        }
        function onPictureReady(key, path) { if (key === "") view.attachPaths([path]) }
        function onDraftFollowed(before, next) {
            if (pointers.expanded(box.text) === before) view.setBox(next)
        }
        function onLoadingOlderChanged() { if (!view.session.loadingOlder) aboveSoon.restart() }
        function onCopyReady(text) { view.copyText(text) }
        // Stop gave back the messages still queued, an Edit its message, ✎ (Alt+Up) a queued one, or one could not be
        // sent: their text is in the box again, and their pictures and files are its attachments again (each message's
        // markers follow where its pictures land). They join what the box holds as they come: over a slow link that is
        // seconds after the press, and what was typed meanwhile was gone (Dec 23).
        function onRestored(messages) {
            view.editing = false
            const given = JSON.parse(messages)
            if (given.length === 0) return
            const texts = []
            const files = []
            for (const message of given) {
                const part = Attach.splitAttached(message.text)
                const places = JSON.parse(view.session.holdPictures(JSON.stringify(message.images)))
                texts.push(Attach.renumberImageMarkers(part.text, (n) => places[n - 1] ?? n))
                for (const file of part.files) files.push(file)
            }
            if (files.length > 0) view.session.holdFiles(JSON.stringify(files))
            const text = view.session.restoredText(JSON.stringify(texts), box.text)
            const shown = pointers.learn({ text: text, caret: text.length })
            view.givingBack = true
            box.text = shown.text
            view.givingBack = false
            box.cursorPosition = shown.caret
            if (!view.keysTaken(true)) box.forceActiveFocus()
        }
    }
    // The message box takes the keys when a chat opens, as the web app's does.
    Component.onCompleted: {
        drawRows()
        standing = true
    }
    /** This view is made. */
    property bool standing: false
    // What the chat says is drawn as it comes, except while something in the app scrolls: then once that has settled, or
    // a second later. A chat just opened, and the older messages a scroll up asks for, never wait.
    property string drawnChat: ""
    property real heldSince: 0
    property bool olderComing: false
    function rowsCame() {
        const now = Date.now()
        const waits = Motion.scrolling && session.chatId === drawnChat && !olderComing && now - (heldSince || now) < 1000
        if (!waits) drawRows()
        else if (heldSince === 0) heldSince = now
    }
    function askOlder() {
        olderComing = true
        olderProblem = ""
        session.loadOlder()
    }
    function drawRows() {
        heldSince = 0
        drawnChat = session.chatId
        if (!session.loadingOlder) olderComing = false
        sync(session.transcript)
        aboveSoon.start()
    }
    // Once a window of older messages is drawn: whether the next one is wanted at once (`askAbove`).
    Timer { id: aboveSoon; interval: 200; onTriggered: transcript.askAbove() }
    Connections {
        target: Motion
        function onScrollingChanged() { if (!Motion.scrolling && view.heldSince !== 0) view.drawRows() }
    }
    function focusBox() { box.forceActiveFocus() }
    // Whether the keys are in a menu or a dialog over the window or, with `texts`, in a text being written: what comes to
    // this chat by itself leaves them there. A new chat gets its id a second after its first message, and many on a slow
    // line: a path typed into "Open a folder" by then went into the chat's box, and its Enter sent it (Dec 23).
    function keysTaken(texts) {
        const at = view.Window.activeFocusItem
        if (at === null) return false
        if (texts && at.cursorPosition !== undefined) return true
        for (let item = at; item !== null; item = item.parent) if (item === view.Overlay.overlay) return true
        return false
    }

    // The chat's own waits, by the web's names: its first messages, then (over what this computer kept) its newest.
    readonly property bool stillOpening: session.chatState === "opening" && session.chatId !== ""
    WaitProbe { name: "chat: first messages"; screen: "chat"; waiting: view.stillOpening && transcript.count === 0 }
    WaitProbe { name: "chat: newest messages"; screen: "chat"; waiting: view.stillOpening && transcript.count > 0 }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 1
        spacing: 0

        ListView {
            id: transcript
            objectName: "transcript"
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            model: rowsModel
            // Rows hold their own room (`.tr-row`'s 10 px above and under), as the web's list: no gap between them, the
            // band at the top, 16 px under the last.
            spacing: 0
            topMargin: 0
            bottomMargin: 0
            boundsBehavior: Flickable.StopAtBounds
            // Rows are built this far beyond the view, not ListView's 320 px: it guesses the rows it has not built from
            // the average of those it has, and beside one tall reply the few short rows under it (`model →` lines) were
            // built and dropped in turn as the view moved, so the guess, the content's height and the end each followed
            // the other without end. A chat ending that way opened blank and kept the CPU busy (live test, 2026-12-16).
            cacheBuffer: 4000
            // At the end while the reader is there; a scroll up (by wheel, drag or the bar) lets go of it, back at the
            // end takes it again. Near the top the next older messages are read; the list keeps the rows on screen in
            // place when they arrive above them.
            property bool follow: true
            // The row being read and where it sits, kept while the reader is up in the chat: a narrower or wider view
            // wraps every row above it again, so the same contentY showed rows 105 lines earlier after a resize from
            // 1280 to 900 px (live test, 2026-12-10). After a width change the row goes back where it was, and again
            // each time the content's height changes in the next 400 ms: a long reply's text wraps over more than one
            // pass, and putting it back once used its old height (line 145 came back as 73, round 6). A drag that
            // resizes in many steps keeps the first anchor until the rewrapping settles.
            property var readAt: null
            property var rewrapAnchor: null
            property bool rewrapping: false
            onMovementEnded: follow = atYEnd
            /** Within `px` of the end. */
            function nearEnd(px) { return originY + contentHeight - (contentY + height) <= px }
            /** A scroll that settled: near the end takes it (and goes there); it never lets go of it. Down, near is the
             *  web's `AT_END_PX`: a reply that grows by a line in the frame a scroll ends leaves the view a line short of
             *  an exact end. Up it is `LEAVES_PX`: with as much, a touchpad's scroll of less was taken back. */
            function settled() {
                if (follow || !nearEnd(view.goesUp ? 24 : 80)) return
                follow = true
                positionViewAtEnd()
            }
            // What the end loses (a "thinking…" that gives way to a reply, a call that joins its group) stays as room under
            // the last row for the next ones, so the lines above only go up, as new ones come in, and stay for a reader a
            // little above the end (`endroom.mjs`). It is worked out as the rows are laid out, before they show; the footer
            // holds it.
            readonly property var ends: EndRoom.endRoom()
            property real room: 0
            /** The next frame shows the rows otherwise than the last one did. */
            property bool anew: false
            property bool keeping: false
            /** The rows end higher than in the last frame. */
            property bool shorter: false
            property real lengthWas: 0
            property real heightWas: 0
            /** Where a row starts; undefined for one that is gone, or too far from the view to be made. */
            function startOf(key) {
                const index = view.heldKeys.lastIndexOf(key)
                const item = index < 0 ? null : itemAtIndex(index)
                return item === null ? undefined : item.y
            }
            function keepEnd() {
                anew = true
                // The room's own change lays the rows out and comes back here.
                if (keeping || footerItem === null) return
                keeping = true
                room = view.filling ? 0 : Math.round(ends.roomFor(footerItem.y, startOf))
                keeping = false
            }
            /** Every row stands anew (another chat, another width): nothing of before holds. */
            function endsAnew() {
                ends.clear()
                room = 0
                shown = null
            }
            /** The end stands at the view's foot in the very frame that shows the rows anew. The list goes after an end that
             *  got shorter while it lays the rows out, before the room is there, and `toEnd` comes a frame later: the lines
             *  went down and up again. */
            function stayAtEnd() {
                if (!follow || view.filling || footerItem === null) return
                const y = Math.max(originY - topMargin, footerItem.y + footerItem.height - height)
                if (Math.abs(contentY - y) >= 1) contentY = y
            }
            /** The lines of a reader a little above the end stand where they stood, too: the list took them down with an end
             *  that got shorter than what they see. */
            function stayPut() {
                if (follow || !shorter || wheel.moves || bar.pressed || rewrapping) return
                const y = ends.topFor(startOf)
                if (y !== undefined && y - contentY >= 1) contentY = y
            }
            /** Whether the end is in the view, or less than half of it further down: a reader further up has no part in it. */
            function partInEnd() { return footerItem !== null && footerItem.y - contentY - height <= height / 2 }
            /** Called in the frame that shows the rows, once they are laid out: what the next layout goes by. */
            function noteEnd() {
                anew = false
                shorter = false
                if (footerItem === null || height <= 0) return
                const rows = []
                for (let index = partInEnd() ? count - 1 : -1; index >= 0; index--) {
                    const item = itemAtIndex(index)
                    if (item === null) break
                    rows.unshift({ key: view.heldKeys[index], start: item.y })
                    if (item.y < contentY) break
                }
                ends.drawn({ room: room, end: footerItem.y, top: contentY, view: height, rows: rows })
                // A reader further up keeps only the room they see.
                if (!follow && room > 0) room = ends.roomFor(footerItem.y, startOf)
                watchLines(rows)
            }
            Connections {
                target: transcript.Window.window
                enabled: transcript.anew
                function onAfterAnimating() {
                    transcript.keepEnd()
                    transcript.stayAtEnd()
                    transcript.stayPut()
                    transcript.noteEnd()
                }
            }
            // Lines that go down under a reader who follows all the same: a jump, told to the server as the web's
            // (`perf/stillness.ts`), unless the reader's own press or the view's size moved them.
            property var shown: null
            function watchLines(rows) {
                const before = shown
                shown = !follow || view.filling ? null
                    : { height: height, width: width, rows: rows.map((row) => ({ key: row.key, top: row.start - contentY })) }
                if (before === null || shown === null || before.height !== height || before.width !== width) return
                for (const row of shown.rows) {
                    // Under all entries: one that comes in over it, a long reply, takes it down.
                    if (/^live:(working|shell|tools)/.test(row.key)) continue
                    const was = before.rows.find((one) => one.key === row.key)
                    if (was === undefined) continue
                    if (row.top - was.top >= 8) Waits.jumped("the text at a chat's end", row.top - was.top, "chat")
                    return
                }
            }
            onContentYChanged: {
                if (follow || partInEnd()) anew = true
                if (bar.pressed)
                    follow = atYEnd
                else if (!follow)
                    barShown.restart()
                view.placeBar()
                if (!follow && !rewrapping)
                    readAt = view.onScreen()
                if (nearTop) view.askOlder()
            }
            readonly property bool nearTop: contentY - originY < 400 && count > 0 && view.above.length === 0 && view.session.hasOlder && !view.session.loadingOlder
            /** The next older messages again, when the last ones left the view near its top: a run of calls folds into the
             *  row it joins and nothing moved, so "Loading earlier messages…" stood there for good (Dec 23). Not after
             *  a read that failed: that one is the reader's to try again. */
            function askAbove() { if (nearTop && view.olderProblem === "") view.askOlder() }
            onWidthChanged: {
                endsAnew()
                rewrap()
            }
            Connections {
                target: Theme
                function onRestylesChanged() {
                    transcript.endsAnew()
                    transcript.rewrap()
                }
            }
            function rewrap() {
                if (follow || (readAt === null && !rewrapping))
                    return
                if (!rewrapping)
                    rewrapAnchor = readAt
                rewrapping = true
                rewrapSoon.restart()
                rewrapSettle.restart()
            }
            Timer {
                id: rewrapSettle
                interval: 400
                onTriggered: {
                    // The texts are still coming to another style, those out of sight last.
                    if (Theme.turning) return restart()
                    view.putRewrapped()
                    transcript.rewrapping = false
                    transcript.readAt = view.onScreen()
                }
            }
            // To the end on the next turn of the event loop, if the reader still follows it then: a chat come back to
            // takes its reading place while its rows arrive (`sync`), after these were asked for.
            function toEnd() { if (follow) positionViewAtEnd() }
            onContentHeightChanged: {
                if (contentHeight < lengthWas) shorter = true
                lengthWas = contentHeight
                keepEnd()
                if (follow) Qt.callLater(toEnd)
                else if (rewrapping) rewrapSoon.restart()
            }
            onCountChanged: if (follow) Qt.callLater(toEnd)
            // A box that grows a line, or a window made lower, takes its room from the view's foot: the last answer stays in
            // sight for a reader at the end (it went under the box, Dec 22).
            // It takes the room first, and a box emptied by its message gives some for that message's row.
            onHeightChanged: {
                const taller = height - heightWas
                heightWas = height
                if (follow && taller < 0) ends.give(-taller)
                else if (follow && taller > 0 && view.justSent) ends.take(taller)
                keepEnd()
                placeBarSoon.restart()
                if (follow) Qt.callLater(toEnd)
            }
            // The bar (`view.placeBar`, `view.scrollToShare`): shown while it is hovered or pressed and for a moment after
            // the reader scrolls, as the web's; wheel scrolling sets contentY itself, so ListView never counted as moving
            // and the bar showed only under the pointer (round 5).
            AppScrollBar {
                id: bar
                parent: transcript
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.bottom: parent.bottom
                z: 11
                width: 8
                orientation: Qt.Vertical
                policy: ScrollBar.AsNeeded
                active: hovered || pressed || barShown.running
                onPositionChanged: if (pressed) view.scrollToShare(position)
                onPressedChanged: if (!pressed) view.placeBar()
                Timer { id: barShown; interval: 900 }
            }
            // The wheel and touchpad as Zen scrolls; a move up lets go of the end, a move that ends there takes it. A move
            // never lets go by settling: scrolling down at the end while a reply streams settled in a frame where the
            // reply had just grown, read as not at the end, and the view stopped following (the owner's stutter,
            // 2026-12-11).
            SmoothScroll {
                id: wheel
                parent: transcript
                anchors.fill: parent
                z: 10
                flickable: transcript
                onMoved: (up) => {
                    if (up) transcript.follow = false
                    view.goesUp = up
                    view.moved = true
                    spareSoon.start()
                }
                onSettled: transcript.settled()
            }
            // Why a link did not open (`view.say`), over the foot of the transcript.
            Rectangle {
                parent: transcript
                z: 11
                visible: view.linkSaid !== ""
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 12
                anchors.horizontalCenter: parent.horizontalCenter
                width: Math.min(linkSaidText.implicitWidth + 24, parent.width - 32)
                height: linkSaidText.implicitHeight + 16
                radius: Theme.radius(8)
                color: Theme.card
                border.color: Theme.l2
                Label {
                    id: linkSaidText
                    anchors.fill: parent
                    anchors.margins: 8
                    anchors.leftMargin: 12
                    anchors.rightMargin: 12
                    text: view.linkSaid
                    color: Theme.t1
                    font.pixelSize: Theme.px(13)
                    wrapMode: Text.Wrap
                }
            }
            // The band at the top (the web's `TranscriptList` edge, 44 px): the chat's beginning and the day it began, or
            // the earlier messages loading.
            header: Item {
                width: ListView.view.width
                // Under the band the web's list has 22 px of its own before the first message.
                height: view.banded ? 66 : 0
                RowLayout {
                    id: edge
                    // A chat still opening shows what was just sent into it before its own messages are here.
                    readonly property bool opening: view.session.chatState === "opening" && view.session.chatId !== ""
                    anchors.horizontalCenter: parent.horizontalCenter
                    y: (44 - height) / 2
                    visible: view.banded
                    spacing: 8
                    // Turns only while a read of them is under way: a running animation makes the window draw a frame
                    // each vsync even while this band is out of view above the rows (a long chat kept its older
                    // entries unread and drew 500 frames a second at idle on a software renderer, Dec 20).
                    BusyIndicator {
                        visible: (view.session.hasOlder || edge.opening) && view.olderProblem === ""
                        // An open that waits for a link has nothing under way.
                        running: visible && (view.session.loadingOlder || (edge.opening && view.session.state === "connected"))
                        Layout.preferredWidth: 14
                        Layout.preferredHeight: 14
                    }
                    WaitProbe {
                        name: "chat: older messages"
                        screen: "chat"
                        waiting: view.session.loadingOlder && transcript.contentY - transcript.originY < 44
                    }
                    Label {
                        text: view.olderProblem !== "" ? "Couldn't load earlier messages."
                            : view.session.hasOlder || edge.opening ? "Loading earlier messages…"
                            : Inchat.beginningLine(view.firstBegan, view.beginning)
                        color: Theme.t3
                        font.pixelSize: Theme.px(12)
                    }
                    AppButton {
                        visible: view.olderProblem !== ""
                        text: "Try again"
                        onClicked: view.askOlder()
                    }
                }
            }
            // Why the chat could not open, under its messages, with what to do: Try again, or New chat when opening it
            // again would fail the same way (the web app's notice, `openFailure.ts`).
            footer: Item {
                width: ListView.view.width
                // The 16 px under the last row are the footer's: a list moved to its end leaves its margin out.
                height: (failure.visible ? failure.height + 20 : 0) + 16 + transcript.room
                // The web's notice (`openFailure.ts`): a raised card with the border's line, the reason in the error's ink,
                // then New chat or Try again and × at its right.
                Rectangle {
                    id: failure
                    visible: view.session.chatState === "failed" && !view.failureDismissed
                    anchors.horizontalCenter: parent.horizontalCenter
                    anchors.top: parent.top
                    anchors.topMargin: 10
                    width: Math.min(view.column, parent.width - 32)
                    height: failureRowItems.implicitHeight + 16
                    radius: Theme.radius(8)
                    color: Theme.raise
                    border.color: Theme.l2
                    Accessible.role: Accessible.AlertMessage
                    RowLayout {
                        id: failureRowItems
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.leftMargin: 12
                        anchors.rightMargin: 12
                        spacing: 8
                        Label {
                            Layout.fillWidth: true
                            text: view.session.chatProblem
                            color: Theme.bad
                            font.pixelSize: Theme.px(13)
                            wrapMode: Text.Wrap
                        }
                        Button {
                            id: failureAction
                            visible: view.session.chatAction !== ""
                            text: view.session.chatAction === "new-chat" ? "New chat" : "Try again"
                            onClicked: view.session.chatAction === "new-chat" ? view.session.newChat() : view.session.reopen()
                            leftPadding: 8
                            rightPadding: 8
                            contentItem: RowLayout {
                                spacing: 4
                                Icon {
                                    visible: view.session.chatAction === "new-chat"
                                    shape: "plus"
                                    size: 12
                                    color: Theme.t1
                                }
                                Label {
                                    text: failureAction.text
                                    color: Theme.t1
                                    font.pixelSize: Theme.px(12)
                                    font.weight: Font.Medium
                                }
                            }
                            background: Rectangle {
                                implicitHeight: 24
                                radius: Theme.radius(6)
                                color: failureAction.hovered ? Theme.l2 : Theme.raise
                            }
                        }
                        ToolButton {
                            id: failureDismiss
                            Accessible.name: "Dismiss"
                            implicitWidth: 24
                            implicitHeight: 24
                            onClicked: view.failureDismissed = true
                            contentItem: Item {
                                Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: failureDismiss.hovered ? Theme.t1 : Theme.t3 }
                            }
                            background: Rectangle { radius: Theme.radius(6); color: failureDismiss.hovered ? Theme.l1 : "transparent" }
                        }
                    }
                }
            }

            delegate: Item {
                id: slot
                readonly property bool goesInParts: true // its end, by `TakeDown` (cpp/pace.cpp)
                required property string json
                required property string key
                /** Its body when that was made ahead, else null: it is made with the row. */
                readonly property RowBody made: view.takeMade(key)
                width: transcript.width
                height: (made ?? own).height + 20
                onHeightChanged: view.measured(key, height)
                Component.onCompleted: {
                    if (made !== null) {
                        made.parent = slot
                        made.json = Qt.binding(() => slot.json)
                    } else Pace.settle(own)
                    view.measured(key, height)
                    view.live[key] = (view.live[key] ?? 0) + 1
                    if (view.moved) spareSoon.start()
                }
                Component.onDestruction: {
                    if (view !== null) view.live[key] -= 1
                    if (made !== null && view !== null) view.keepMade(key, made)
                }
                RowBody {
                    id: own
                    active: slot.made === null
                    json: active ? slot.json : "{}"
                }
            }

            // A new chat's first screen (the web's `Welcome`): the logo, the greeting, where omp will work, the box's keys.
            ColumnLayout {
                // On the list itself, not in its content (empty, 0 px tall, so centring there drew it above the view).
                parent: transcript
                anchors.centerIn: parent
                width: Math.min(view.column, parent.width - 32)
                // A chat with nothing in it yet (the web's `controller.isNew`), from the moment it is asked for: it went as
                // soon as the chat had opened, and left an empty window.
                visible: !view.readOnly && rowsModel.count === 0 && !view.filling && (view.session.chatState === "open" || (view.session.fresh && view.session.chatState !== "failed"))
                spacing: 12
                Image {
                    Layout.alignment: Qt.AlignHCenter
                    source: "logo.svg"
                    sourceSize: Qt.size(36, 36)
                    opacity: 0.9
                }
                // Each piece no wider than the column, so a narrow window wraps it rather than cutting it off at its
                // sides (three windows side by side, live test round 7).
                Label {
                    Layout.alignment: Qt.AlignHCenter
                    Layout.maximumWidth: parent.width
                    text: "What are we working on?"
                    color: Theme.t1
                    font.pixelSize: Theme.px(16)
                    font.weight: Font.Medium
                    wrapMode: Text.WordWrap
                    horizontalAlignment: Text.AlignHCenter
                }
                Label {
                    Layout.alignment: Qt.AlignHCenter
                    Layout.maximumWidth: parent.width
                    text: Inchat.folderTail(view.chatFolder)
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(12)
                    elide: Text.ElideMiddle
                }
                KeyHints {
                    Layout.alignment: Qt.AlignHCenter
                    Layout.maximumWidth: parent.width
                    hints: [["/", "commands"], ["@", "files"], ["!", "shell"], ["Enter", "send"]]
                }
            }

            // Only for a reader who left the end: a pill at the transcript's foot that goes back to the end and follows it
            // again (the web's Jump to latest).
            Button {
                id: jumpToLatest
                parent: transcript
                z: 11
                visible: rowsModel.count > 0 && !transcript.follow && !transcript.nearEnd(80)
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 12
                anchors.horizontalCenter: parent.horizontalCenter
                implicitHeight: 30
                leftPadding: 12
                rightPadding: 12
                text: "Jump to latest"
                Accessible.name: "Jump to latest"
                contentItem: Row {
                    spacing: 6
                    Icon { anchors.verticalCenter: parent.verticalCenter; shape: "arrow-down"; size: 14 }
                    Label {
                        anchors.verticalCenter: parent.verticalCenter
                        text: jumpToLatest.text
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                    }
                }
                background: Rectangle {
                    radius: height / 2
                    color: jumpToLatest.hovered ? Theme.l2 : Theme.raise
                    border.color: Theme.l2
                }
                onClicked: {
                    transcript.follow = true
                    transcript.positionViewAtEnd()
                }
            }
        }

        // The message box: Enter sends, Shift+Enter starts a new line. While omp works, a message steers its reply.
        ColumnLayout {
            visible: !view.readOnly
            Layout.fillWidth: true
            Layout.maximumWidth: view.column
            Layout.alignment: Qt.AlignHCenter
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.bottomMargin: 16
            spacing: 6

            // omp's status line floats above what sits over the message box (omp's requests, the box itself) and never
            // over them: an anchor of no height at their top, as wide as the box (the web's toast anchor).
            Item {
                Layout.fillWidth: true
                Layout.preferredHeight: 0
                z: 5
                Toast {
                    anchors.bottom: parent.top
                    anchors.bottomMargin: 4
                    anchors.horizontalCenter: parent.horizontalCenter
                    shown: view.status !== null ? view.status.toast : null
                    onDone: (id) => view.session.dismissToast(id)
                }
            }

            // Its page is the chat's question, as any sign-in's: it waits behind that.
            SignInSoon {
                Layout.fillWidth: true
                Layout.bottomMargin: 2
                visible: soon !== null && view.asks.length === 0
                soon: view.session.chatId === "" || signBack.modelProvider === "" ? null : SignIns.soon(signBack.modelProvider)
                back: signBack
            }
            // What omp waits on: the oldest dialog, one at a time (the web app's `HostRequests`).
            AskCard {
                id: askCard
                Layout.fillWidth: true
                visible: view.asks.length > 0
                request: view.asks.length > 0 ? view.asks[0] : ({ id: "", method: "", params: {}, title: "" })
                waiting: Math.max(0, view.asks.length - 1)
                maxHeight: view.height * 0.55
                chat: view.session.chatId
                store: view.session
                busy: view.answering !== "" && view.answering === request.id
                onAnswered: (answer) => {
                    view.answering = request.id
                    view.session.answer(request.id, JSON.stringify(answer))
                }
            }
            PlanProposal {
                visible: view.inChatProposal !== null && view.planStatus !== null && view.planStatus.enabled === true
                session: view.session
                proposal: view.inChatProposal || ({ planFilePath: "", title: "" })
            }

            // What omp is doing and for how long, or that the chat is paused (the web's working and paused lines); its
            // room stays while nothing runs.
            WorkingLine {
                Layout.fillWidth: true
                visible: view.session.chatId !== ""
                status: view.status
                held: view.heldMessages
                onPause: view.session.pauseChat()
                onResume: view.session.resumeChat()
            }
            RoleTrack {
                id: roleTrack
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.rightMargin: 4
                Layout.bottomMargin: 4
                roles: modelChip.roles
                current: view.session.role
            }

            // What waits for the reply, a pill each as the web's (`QueuedMessages.tsx`): "Steer" or "Follow-up" with its text
            // and pictures, and ✎ to take it back into the box. One still on its way says so once that takes longer than on
            // a good line. A notice (something other than the person sent it) says that and has no ✎. Alt+Up takes the last
            // one back.
            ColumnLayout {
                Layout.fillWidth: true
                Layout.bottomMargin: 2
                visible: view.queuedRows.length > 0
                spacing: 4
                Accessible.role: Accessible.List
                Accessible.name: "Queued messages"
                KeyedRepeater {
                    items: view.queuedRows
                    // omp's queue names none of its messages: by their words, so the others stay as one goes.
                    keyOf: (item) => item.queue + " " + item.message
                    delegate: Rectangle {
                        id: queuedRow
                        required property string json
                        readonly property var modelData: JSON.parse(json)
                        objectName: modelData.going ? "queued-going" : "queued"
                        readonly property bool isNotice: modelData.notice !== null
                        property bool late: false
                        Layout.fillWidth: true
                        implicitHeight: 32
                        radius: Theme.radius(8)
                        color: Theme.raise
                        border.color: Theme.l2
                        Accessible.role: Accessible.ListItem
                        Accessible.name: queuedText.text
                        Timer { interval: 1000; running: queuedRow.modelData.going; onTriggered: queuedRow.late = true }
                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 12
                            anchors.rightMargin: 4
                            spacing: 8
                            Label {
                                text: queuedRow.isNotice ? "Notice" : queuedRow.modelData.queue === "steering" ? "Steer" : "Follow-up"
                                color: Theme.t3
                                font.pixelSize: Theme.small
                            }
                            Label {
                                id: queuedText
                                Layout.fillWidth: true
                                text: queuedRow.isNotice ? queuedRow.modelData.notice : Sent.sentSummary(queuedRow.modelData.message, Attach.splitAttached)
                                textFormat: Text.PlainText
                                elide: Text.ElideRight
                                maximumLineCount: 1
                                color: Theme.t1
                                font.pixelSize: Theme.small
                            }
                            Repeater {
                                model: queuedRow.modelData.pictures
                                delegate: Rectangle {
                                    required property string modelData
                                    required property int index
                                    Layout.preferredWidth: 24
                                    Layout.preferredHeight: 24
                                    radius: Theme.radius(2)
                                    color: "transparent"
                                    border.color: Theme.l2
                                    clip: true
                                    Image {
                                        anchors.fill: parent
                                        anchors.margins: 1
                                        source: parent.modelData
                                        sourceSize.width: 48
                                        fillMode: Image.PreserveAspectCrop
                                        asynchronous: true
                                        Accessible.role: Accessible.Graphic
                                        Accessible.name: "Image " + (parent.index + 1)
                                    }
                                }
                            }
                            Label {
                                visible: queuedRow.modelData.going && queuedRow.late
                                Layout.rightMargin: 8
                                text: "Sending…"
                                color: Theme.t3
                                font.pixelSize: Theme.small
                            }
                            ToolButton {
                                id: takeQueued
                                visible: !queuedRow.isNotice
                                Accessible.name: "Edit queued message"
                                ToolTip.visible: hovered
                                ToolTip.delay: Theme.tipDelay
                                ToolTip.text: "Back into the box"
                                onClicked: view.takeQueued(queuedRow.modelData)
                                // Its own quiet look (the style's grey square hid the pencil, round 24), as the web's ghost icon button.
                                implicitWidth: 24
                                implicitHeight: 24
                                background: Rectangle { radius: Theme.radius(6); color: takeQueued.hovered ? Theme.l1 : "transparent" }
                                contentItem: Item {
                                    Icon { anchors.centerIn: parent; shape: "pencil"; size: 12 }
                                }
                            }
                        }
                    }
                }
            }
            BoxPills {
                Layout.fillWidth: true
                Layout.leftMargin: 4
                Layout.rightMargin: 4
                Layout.bottomMargin: 2
                details: view.chatDetails
                asked: view.asked
                onQuestionsWanted: view.questionsWanted()
                onAgentWanted: view.openAgent("")
            }
            ExtensionWidgets {
                Layout.fillWidth: true
                widgets: view.extensionWidgets
                placement: "aboveEditor"
            }

            MessageBox {
                id: messageBox
                Layout.fillWidth: true
                session: view.session
                tour: true
                listens: true
                commands: view.session.chatId !== ""
                place: view.session.chatId
                // The box takes words while the chat opens, so it does not say otherwise (the owner, Dec 22).
                placeholder: view.session.chatState === "failed" ? "This chat could not be opened" : "Write a message"
                problem: view.problem
                waiting: view.waitingToSend ? view.waitingWords : ""
                pictures: view.held.pictures
                files: view.held.files
                onAttached: (paths) => view.attachPaths(paths)
                takeCopied: () => view.took(view.session.pastePicture())
                onPictureOut: (index) => view.session.removeAttachment(view.held.pictures[index].id)
                onFileAgain: (index) => view.session.sendAttachmentAgain(view.held.files[index].id)
                onFileOut: (index) => view.session.removeAttachment(view.held.files[index].id)
                onSpoken: (text) => view.session.send(text, false)
                onTextChanged: view.boxWritten()
                ownKey: (event, press) => view.boxKey(event, press)
                // Ctrl+Enter queues the message behind omp's reply (sent at once when omp is idle). In the empty box Enter does
                // nothing: Stop is the button's own.
                onSend: (followUp) => { if (followUp ? filled : sendButton.enabled && !sendButton.stops) view.sendMessage(followUp) }

                // The chat's settings: short of room the model's name shortens, and below 22rem the thinking level and Plan
                // show only their icons.
                /** How wide those besides the model's chip are, which takes the room they leave. */
                readonly property real others: [thinkingChip, planChip, goalChip, shellBadge]
                    .filter((item) => item.visible).reduce((sum, item) => sum + item.width + 4, 0)
                toolsWanted: others + modelChip.naturalWidth
                ModelChip {
                    id: modelChip
                    anchors.verticalCenter: parent.verticalCenter
                    maxWidth: messageBox.narrow ? Math.max(Math.round(48 * Theme.rem), messageBox.toolsRoom - messageBox.others) : Number.POSITIVE_INFINITY
                    session: view.session
                    onHubWanted: (role) => view.hubWanted(role)
                }
                ThinkingChip { id: thinkingChip; anchors.verticalCenter: parent.verticalCenter; compact: messageBox.narrow; session: view.session }
                PlanChip { id: planChip; anchors.verticalCenter: parent.verticalCenter; compact: messageBox.narrow; session: view.session }
                GoalChip {
                    id: goalChip
                    anchors.verticalCenter: parent.verticalCenter
                    session: view.session
                    goal: view.chatDetails?.goal ?? null
                }
                // The `!`/`$` mode the text is in, as the web box's badge.
                Rectangle {
                    id: shellBadge
                    anchors.verticalCenter: parent.verticalCenter
                    objectName: "shell-mode"
                    visible: view.shell !== null
                    implicitWidth: shellLabel.implicitWidth + 16
                    width: implicitWidth
                    implicitHeight: 22
                    height: implicitHeight
                    radius: Theme.radius(6)
                    color: Theme.l2
                    Label {
                        id: shellLabel
                        anchors.centerIn: parent
                        text: view.shell === null ? "" : view.shell.method + (view.shell.excludeFromContext ? " · not in context" : "")
                        color: Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                    }
                }

                keys: [
                    // Queue for later, as the web box's clock beside the mic (`QueueLater.tsx`, #14): once words
                    // alone are typed in a chat that is open, the message becomes a task for this chat, sent as
                    // soon as it is free, after its window resets, or at a time; it waits on the dashboard's Tasks.
                    Button {
                        id: laterButton
                        objectName: "queue-later"
                        visible: box.text.trim() !== "" && !view.holding && view.session.chatId !== ""
                        enabled: view.session.state === "connected"
                        implicitWidth: 28
                        implicitHeight: 28
                        Accessible.name: "Queue for later"
                        ToolTip.visible: hovered && !laterPopup.visible
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: "Queue for later"
                        onClicked: laterPopup.visible ? laterPopup.close() : laterPopup.open()
                        contentItem: Item {
                            Icon { anchors.centerIn: parent; shape: "clock"; size: 16; color: Theme.t1 }
                        }
                        background: Rectangle {
                            radius: Theme.radius(6)
                            color: laterButton.hovered || laterPopup.visible ? Theme.l1 : "transparent"
                        }
                        Popup {
                            id: laterPopup
                            focus: true
                            property string when: "free"
                            property string at: ""
                            property string problem: ""
                            property bool saving: false
                            width: 300
                            x: laterButton.width - width
                            y: -height - 6
                            padding: 12
                            onOpened: {
                                problem = ""
                                at = D.localInput(D.inAnHour(Date.now()))
                            }
                            function queue() {
                                const text = box.text.trim()
                                if (text === "" || saving) return
                                let goes = { kind: when }
                                if (when === "at") {
                                    const ms = D.fromLocalInput(at)
                                    if (ms === null) {
                                        problem = "Pick the time it goes."
                                        return
                                    }
                                    goes = { kind: "at", at: ms }
                                }
                                saving = true
                                problem = ""
                                const sent = box.text
                                laterCalls.call("A0.tasks", "add", { text: pointers.expanded(text), target: { kind: "chat", threadId: view.session.chatId }, when: goes }, () => {
                                    saving = false
                                    // What was typed since stays in the box, as the web's `queueLater`.
                                    const now = box.text
                                    box.text = now === sent ? "" : now.startsWith(sent) ? now.slice(sent.length).replace(/^\s+/, "") : now
                                    laterPopup.close()
                                }, (words) => {
                                    saving = false
                                    problem = words
                                })
                            }
                            background: PopSurface { radius: Theme.radius(8) }
                            contentItem: ColumnLayout {
                                spacing: 4
                                Accessible.role: Accessible.Dialog
                                Accessible.name: "Queue for later"
                                Keys.onReturnPressed: (event) => {
                                    if (event.modifiers & Qt.ShiftModifier) return
                                    laterPopup.queue()
                                }
                                Keys.onEnterPressed: laterPopup.queue()
                                Label { text: "Queue this message for later"; color: Theme.t1; font.pixelSize: Theme.px(13); font.weight: Font.Medium }
                                ButtonGroup { id: laterGroup }
                                AppRadio { Layout.fillWidth: true; ButtonGroup.group: laterGroup; text: "When this chat is free"; checked: laterPopup.when === "free"; onClicked: laterPopup.when = "free" }
                                AppRadio { Layout.fillWidth: true; ButtonGroup.group: laterGroup; text: "After its window resets"; checked: laterPopup.when === "reset"; onClicked: laterPopup.when = "reset" }
                                AppRadio { Layout.fillWidth: true; ButtonGroup.group: laterGroup; text: "At a time"; checked: laterPopup.when === "at"; onClicked: laterPopup.when = "at" }
                                WhenPicker {
                                    visible: laterPopup.when === "at"
                                    Layout.fillWidth: true
                                    value: laterPopup.at
                                    onPicked: (value) => laterPopup.at = value
                                }
                                Label {
                                    Layout.fillWidth: true
                                    text: "It waits on the dashboard's Tasks and goes only while this chat is free: no turn running, not paused."
                                    color: Theme.t3
                                    font.pixelSize: Theme.px(12)
                                    wrapMode: Text.Wrap
                                }
                                Label {
                                    visible: laterPopup.problem !== ""
                                    Layout.fillWidth: true
                                    text: laterPopup.problem
                                    color: Theme.bad
                                    font.pixelSize: Theme.px(12)
                                    wrapMode: Text.Wrap
                                }
                                SettingRow.Plain {
                                    filled: true
                                    text: "Queue it"
                                    enabled: !laterPopup.saving
                                    onClicked: laterPopup.queue()
                                }
                            }
                        }
                        PortCalls { id: laterCalls }
                    }
                ]
                // Send; while omp works it steers the reply, and with nothing typed or attached it is Stop.
                sendKey: BoxSend {
                    id: sendButton
                    objectName: "send-button"
                    readonly property bool stopping: stops && view.status !== null && view.status.stopping === true
                    stops: view.session.working && !messageBox.filled && !view.justSent
                    outlined: view.session.working
                    turning: stopping
                    // Without a link too: a message waits on this computer for the next one (`once`).
                    enabled: !view.waitingToSend && (stops || messageBox.filled)
                    label: stops ? "Stop" : view.session.working ? "Steer" : "Send"
                    tip: view.waitingToSend ? view.waitingWords
                        : stopping ? "Stopping…" : stops ? "Stop" : view.session.working ? "Steer the reply  Enter · Follow-up  Ctrl+Enter" : "Send  Enter"
                    ToolTip.visible: hovered || view.waitingToSend
                    onClicked: {
                        if (!enabled) return
                        if (!stops) view.sendMessage(false)
                        else if (!stopping) view.session.stop()
                    }
                }
            }
            ExtensionWidgets {
                Layout.fillWidth: true
                widgets: view.extensionWidgets
                placement: "belowEditor"
                hidden: messageBox.recording
            }
        }
    }

    // —— Rows ——

    // Your message: a bubble at the right, as the web app's Tern turn, with Copy and Edit under it while the pointer is
    // on it (`MessageActions.tsx`); Edit once omp has saved the message and while omp is idle. The files it names are
    // chips in the bubble, its pictures under it, each captioned as its marker names it (`AttachedFiles`, `SentImages`).
    Component {
        id: userRow
        Item {
            id: r
            readonly property var row: parent ? parent.row : ({})
            // What was typed, its files, and what an app added to it (`readSent`): the bubble holds only what was typed.
            readonly property var sent: Sent.readSent(r.row.markdown ?? "", Attach.splitAttached)
            readonly property var tags: {
                const tags = []
                if (r.sent.context !== null)
                    tags.push({ icon: "eye", words: Sent.describeHostContext(r.sent.context), tip: r.sent.context.uri ?? r.sent.context.title })
                if (r.sent.mentions !== null)
                    for (const item of r.sent.mentions.items) tags.push({ icon: "at", words: item.title, tip: item.uri ?? item.title })
                // The web lists them left to right (what was open, then the mentions); the row below lays them out from the
                // right, so it gets them last first.
                return tags.reverse()
            }
            readonly property var pictures: r.row.pictures ?? []
            readonly property bool canEdit: r.row.editable === true && !view.session.working
                                            && view.session.chatState === "open" && !view.editing
            // Your turn as the style draws it (`looks.css`): Tern's bubble, Glass's pill and Roomy's Messages bubble at
            // the right; Paper's quotation in the margin, Console's ruled line and Blocks' prompt line at the left, the
            // last two across the column.
            readonly property string turn: Theme.style.turn
            readonly property bool atLeft: turn === "quote" || turn === "rule" || turn === "prompt"
            readonly property bool across: turn === "rule" || turn === "prompt"
            readonly property bool filled: turn === "pill" || turn === "messages"
            // Tern's bubble: 8 by 14 (`.tr-row--user .tr-body`).
            readonly property real padY: turn === "quote" ? 2 : turn === "rule" ? 1 : turn === "bubble" ? 8 : 10
            readonly property real padLeft: turn === "quote" ? 19 : turn === "rule" ? 14 : turn === "prompt" ? 30
                                            : turn === "pill" ? 18 : turn === "bubble" ? 14 : 16
            readonly property real padRight: turn === "quote" || turn === "rule" ? 0 : turn === "prompt" ? 14
                                             : turn === "pill" ? 18 : turn === "bubble" ? 14 : 16
            readonly property real widest: across ? width : turn === "messages" ? width * 0.8 : Math.min(width * 0.85, 600)
            property bool copied: false
            width: parent ? parent.width : 0
            // Copy and Edit's 24 px row under the message reaches into the room under this one.
            height: sentColumn.height + 16
            HoverHandler { id: messageHover; acceptedDevices: Theme.pointers }
            Timer { id: copiedFor; interval: 1500; onTriggered: r.copied = false }
            // Edit comes and goes at Copy's left, so Copy never moves: with Edit at its right, the click meant for Copy
            // landed on an Edit that had just come, and took the message back out of the chat (Dec 23).
            Row {
                anchors.right: parent.right
                y: sentColumn.height + 3
                spacing: 2
                opacity: messageHover.hovered || copyButton.activeFocus || editButton.activeFocus ? 1 : 0
                readonly property var mask: opacity > 0 ? null : Theme.nowhere
                MessageButton {
                    id: editButton
                    containmentMask: parent.mask
                    visible: r.canEdit
                    shape: "pencil"
                    label: "Edit this message"
                    onClicked: {
                        view.editing = true
                        view.session.edit(r.row.entryId)
                    }
                }
                MessageButton {
                    id: copyButton
                    containmentMask: parent.mask
                    shape: r.copied ? "check" : "copy"
                    label: r.copied ? "Copied" : "Copy this message"
                    onClicked: {
                        if ((r.row.more ?? 0) > 0) view.session.copyWhole(r.row.key)
                        else view.copyText(r.sent.text)
                        r.copied = true
                        copiedFor.restart()
                    }
                }
            }
            ColumnLayout {
                id: sentColumn
                x: r.atLeft ? 0 : parent.width - width
                width: r.widest
                spacing: 6
                // Over the message, quiet tags for what was added to it, not inside it (`SentContext`): what was open in the
                // app a side panel sat in, and each page it mentioned, its address in a tip.
                Flow {
                    Layout.alignment: Qt.AlignRight
                    Layout.maximumWidth: r.widest
                    visible: r.tags.length > 0
                    spacing: 8
                    layoutDirection: Qt.RightToLeft
                    Repeater {
                        model: r.tags
                        delegate: Row {
                            id: tag
                            required property var modelData
                            spacing: 4
                            ToolTip.visible: tagHover.hovered
                            ToolTip.delay: Theme.tipDelay
                            ToolTip.text: modelData.tip
                            HoverHandler { id: tagHover }
                            Icon {
                                anchors.verticalCenter: parent.verticalCenter
                                shape: tag.modelData.icon === "eye" ? "eye" : "at-sign"
                                size: 12
                                color: Theme.t3
                            }
                            Label {
                                text: tag.modelData.words
                                color: Theme.t3
                                font.pixelSize: Theme.px(12)
                                elide: Text.ElideRight
                                width: Math.min(Math.ceil(implicitWidth), r.widest - 30)
                            }
                        }
                    }
                }
                Rectangle {
                    id: bubble
                    /** As wide as the widest figure drawn in it (a chart under its table), a card or a widget as wide as it gets. */
                    readonly property real figuresWidth: words.blocks.reduce((most, block) => Math.max(most,
                        block.kind === "card" || block.kind === "widget" ? r.widest : block.drawn ? block.drawn.width ?? 0 : 0), 0)
                    Layout.alignment: r.atLeft ? Qt.AlignLeft : Qt.AlignRight
                    visible: r.sent.text !== "" || r.sent.files.length > 0
                    Layout.preferredWidth: r.across ? r.widest
                        : Math.min(r.widest, Math.max(Math.ceil(Math.max(wordsWidth.implicitWidth, words.implicitWidth)) + 1, figuresWidth, r.sent.files.length > 0 ? 280 : 0) + r.padLeft + r.padRight)
                    Layout.preferredHeight: bubbleColumn.implicitHeight + 2 * r.padY
                    radius: r.turn === "bubble" ? Theme.radius(12) : r.turn === "prompt" ? 3 : r.turn === "pill" ? 22
                        : r.turn === "messages" ? 20 : 0
                    bottomRightRadius: r.filled ? 6 : radius
                    color: r.turn === "bubble" ? Theme.raise : r.turn === "prompt" ? Theme.codeBg
                        : r.filled ? Theme.accentFill : "transparent"
                    border.width: r.turn === "prompt" ? 1 : 0
                    border.color: Theme.l2
                    // Paper's and Console's bar at the left, in the accent.
                    Rectangle {
                        visible: r.turn === "quote" || r.turn === "rule"
                        width: r.turn === "quote" ? 3 : 2
                        height: parent.height
                        color: Theme.accentInk
                    }
                    // Blocks' prompt mark.
                    Label {
                        visible: r.turn === "prompt"
                        x: 14
                        y: r.padY
                        text: "❯"
                        color: Theme.accentInk
                        font.family: Theme.mono
                        font.pixelSize: 13
                        font.weight: Font.Bold
                    }
                    // The words' widest line, unwrapped: a wrapping TextEdit's own width follows the width it was given,
                    // so the bubble would keep the narrow width it started at and wrap short messages.
                    Text {
                        id: wordsWidth
                        visible: false
                        // A long text is as wide as a bubble gets: its first lines say so.
                        text: r.sent.text.length > 4000 ? r.sent.text.slice(0, 4000) : r.sent.text
                        textFormat: Text.MarkdownText
                        // In the face its words are in now, which come to another style in their turn.
                        font: Qt.font({ family: words.face.family, pixelSize: Math.round(words.face.size), italic: words.face.italic, weight: words.face.weight })
                    }
                    ColumnLayout {
                        id: bubbleColumn
                        anchors.fill: parent
                        anchors.topMargin: r.padY
                        anchors.bottomMargin: r.padY
                        anchors.leftMargin: r.padLeft
                        anchors.rightMargin: r.padRight
                        spacing: 6
                        // Your words as Markdown, as the web's bubble shows them, their links as a reply's.
                        MarkdownText {
                            id: words
                            Layout.fillWidth: true
                            visible: r.sent.text !== ""
                            // `wordsWidth` measures a code span without the room of its chip.
                            ownWidth: r.sent.text.includes("`")
                            markdown: r.sent.text
                            knownIds: view.knownIds
                            folder: view.chatFolder
                            session: view.filesSession
                            color: r.filled ? "#ffffff" : r.turn === "quote" ? Theme.t2 : Theme.t1
                            fontFamily: r.turn === "quote" ? Theme.prose : r.turn === "prompt" ? Theme.mono : Theme.sans
                            italic: r.turn === "quote"
                            weight: r.turn === "rule" ? 550 : Font.Normal
                            fontSize: r.turn === "quote" ? 17 : r.turn === "prompt" ? 13 : Theme.proseSize
                            headingSize: Theme.proseSize
                            onOpenThread: (id) => view.openThread(id)
                            onAnchorAt: (item, y) => view.reveal(item, y)
                            onSaid: (text) => view.say(text)
                        }
                        // A long message comes without its rest until it is asked for (`view::cut_long`).
                        Label {
                            visible: (r.row.more ?? 0) > 0
                            text: "Show all of it (" + Number(r.row.more ?? 0).toLocaleString(Qt.locale("en_US"), "f", 0) + " more characters)"
                            color: r.filled ? "#ffffff" : Theme.accentInk
                            font.pixelSize: Theme.px(12)
                            font.underline: showAllHover.hovered
                            topPadding: 4
                            Accessible.role: Accessible.Button
                            Accessible.name: text
                            HoverHandler { id: showAllHover; cursorShape: Qt.PointingHandCursor }
                            TapHandler { onTapped: view.session.showWhole(r.row.key) }
                        }
                        SentFiles {
                            Layout.fillWidth: true
                            files: r.sent.files
                            onOpened: (name) => view.session.openSent("", name)
                        }
                    }
                }
                Flow {
                    Layout.fillWidth: true
                    visible: r.pictures.length > 0
                    layoutDirection: Qt.RightToLeft
                    spacing: 8
                    Accessible.name: "Pictures sent with the message"
                    Repeater {
                        model: r.pictures
                        delegate: Column {
                            id: sentPicture
                            required property var modelData
                            required property int index
                            spacing: 2
                            Rectangle {
                                width: shot.width + 2
                                height: shot.height + 2
                                radius: Theme.radius(6)
                                color: "transparent"
                                border.color: Theme.l2
                                Image {
                                    id: shot
                                    x: 1
                                    y: 1
                                    readonly property real fit: implicitHeight > 0
                                        ? Math.min(1, 240 / implicitHeight, (r.widest - 2) / implicitWidth) : 1
                                    width: implicitWidth * fit
                                    height: implicitHeight * fit
                                    source: sentPicture.modelData
                                    asynchronous: true
                                    Accessible.name: "Image " + (sentPicture.index + 1)
                                    HoverHandler { cursorShape: Qt.PointingHandCursor }
                                    TapHandler { onTapped: view.Window.window.showPicture({ url: sentPicture.modelData, label: "Image " + (sentPicture.index + 1) }) }
                                }
                            }
                            Label { text: "Image " + (sentPicture.index + 1); color: Theme.t3; font.pixelSize: Theme.px(11) }
                        }
                    }
                }
            }
            // Another person's prompt in a shared chat: who wrote it, beside it.
            Label {
                anchors.right: sentColumn.right
                anchors.rightMargin: bubble.width + 8
                y: bubble.y + (bubble.height - height) / 2
                visible: (r.row.from ?? "") !== ""
                text: r.row.from ?? ""
                color: Theme.t2
                font.pixelSize: Theme.px(11)
                leftPadding: 6
                rightPadding: 6
                topPadding: 2
                bottomPadding: 2
                background: Rectangle { radius: Theme.radius(4); color: Theme.l2 }
            }
        }
    }

    // A reply: its thinking folded to one line, its words as Markdown, each call it made on a line of its own.
    Component {
        id: assistantRow
        ColumnLayout {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            spacing: 8
            // Kept by the view (a streaming row is drawn anew), and Alt+T opens or folds them all.
            readonly property bool thinkingOpen: view.thinkingOpen(row.key)
            readonly property string thinkingCut: row.thinkingCut ?? ""
            readonly property WholeEntry rest: WholeEntry { cut: r.thinkingCut; open: r.thinkingOpen; session: view.session }

            // The thinking's head and, opened, its words (`.tr-think-head`, `.tr-think-body`): "thinking" in faint italics,
            // the words muted and italic beside a line of the border.
            RowLayout {
                visible: r.row.thinking !== "" || r.thinkingCut !== ""
                // The line the web's head stands in: 1.6 of the chat's 14 px.
                Layout.preferredHeight: Theme.px(22)
                spacing: 4
                Icon {
                    shape: "chevron-right"
                    size: 11
                    rotation: r.thinkingOpen ? 90 : 0
                    color: thinkHover.hovered ? Theme.t2 : Theme.t3
                }
                Label {
                    text: "thinking"
                    color: thinkHover.hovered ? Theme.t2 : Theme.t3
                    font.pixelSize: Theme.px(12)
                    font.italic: true
                }
                HoverHandler { id: thinkHover; cursorShape: Qt.PointingHandCursor }
                TapHandler { onTapped: view.toggleThinking(r.row.key) }
            }
            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: -6
                visible: (r.row.thinking !== "" || r.thinkingCut !== "") && r.thinkingOpen
                spacing: 0
                Rectangle {
                    Layout.fillHeight: true
                    Layout.preferredWidth: 2
                    color: Theme.l2
                }
                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 10
                    Layout.topMargin: 2
                    Layout.bottomMargin: 2
                    WaitProbe { name: "chat: thinking"; screen: "chat"; waiting: r.rest.reading }
                    text: r.rest.reading ? "Reading…" : r.row.thinking
                    color: Theme.t2
                    font.pixelSize: Theme.px(12)
                    font.italic: true
                    wrapMode: Text.Wrap
                }
            }
            // The reply's words as Markdown, its code blocks with Copy and colours, its links as the web's.
            MarkdownText {
                Layout.fillWidth: true
                visible: r.row.markdown !== ""
                markdown: r.row.markdown
                // Still streaming: a figure's fence not yet closed holds its room (`FigureBlock.qml`).
                streaming: r.row.pending === true
                knownIds: view.knownIds
                folder: view.chatFolder
                session: view.filesSession
                color: Theme.t1
                // The agent's prose in the style's face and size (Paper's serif reading column).
                fontFamily: Theme.prose
                fontSize: Theme.proseSize
                headingSize: fontSize
                leading: Theme.proseLeading
                onOpenThread: (id) => view.openThread(id)
                onAnchorAt: (item, y) => view.reveal(item, y)
                onSaid: (text) => view.say(text)
                onSetupWanted: (text) => view.setupWanted(text)
            }
            // Each call by index (a Repeater's `modelData` would turn the call's nested arrays into Qt lists).
            SteadyRepeater {
                places: (r.row.calls ?? []).length
                delegate: ToolView { required property int index; call: r.row.calls[index] ?? null; holder: view }
            }
            // A stopped reply: the "aborted" chip, then what omp said ("Interrupted by user"), as the web's `tr-stop`
            // (collab-web `Transcript.tsx`, `transcript.css`).
            RowLayout {
                visible: r.row.stopped === true
                spacing: 8
                Rectangle {
                    implicitHeight: 20
                    implicitWidth: stopChip.implicitWidth + 16
                    radius: height / 2
                    color: Qt.alpha(Theme.warnBase, 0.10)
                    border.color: Qt.tint(Theme.l2, Qt.alpha(Theme.warnBase, 0.5))
                    Label {
                        id: stopChip
                        anchors.centerIn: parent
                        text: "aborted"
                        color: Theme.warn
                        font.family: Theme.mono
                        font.pixelSize: Math.round(Theme.fine(11.5))
                        font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
                    }
                }
                Label {
                    visible: text !== ""
                    Layout.fillWidth: true
                    text: r.row.stopMessage ?? ""
                    color: Theme.bad
                    font.family: Theme.mono
                    font.pixelSize: Math.round(Theme.fine(11.5))
                    font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
                    wrapMode: Text.Wrap
                }
            }
        }
    }

    // A run of tool calls as one card (ToolGroup.qml).
    Component {
        id: groupRow
        ToolGroup {
            width: parent ? parent.width : 0
            row: parent ? parent.row : ({})
            holder: view
        }
    }

    // The tools omp runs before their reply is in: each its own card, running.
    Component {
        id: toolsRow
        ColumnLayout {
            id: running
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            spacing: 8
            SteadyRepeater {
                places: (running.row.calls ?? []).length
                delegate: ToolView { required property int index; call: running.row.calls[index] ?? null; holder: view }
            }
        }
    }

    // omp works: "Thinking…" with its dots.
    Component {
        id: workingRow
        Label {
            text: "Thinking…"
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            SequentialAnimation on opacity {
                loops: Animation.Infinite
                NumberAnimation { to: 0.4; duration: 700 }
                NumberAnimation { to: 1; duration: 700 }
            }
        }
    }

    // A `!` or `$` run: what was run and what it printed, then how it ended, as the web's `ShellBlock`: "running…" with
    // Stop for a `!` command, "cancelled", "exit N" (in red when not 0), "ended" without a code; and "not in context" for
    // `!!`/`$$`. Qt showed nothing for exit 0 and had the web's `$`/`>>>` marks the wrong way round (live test, round 20).
    Component {
        id: shellRow
        Rectangle {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            height: shellColumn.implicitHeight + 16
            radius: Theme.radius(10)
            color: Theme.codeBg
            border.color: Theme.l2
            ColumnLayout {
                id: shellColumn
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: 8
                anchors.leftMargin: 12
                spacing: 4
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    Label {
                        text: r.row.method === "python" ? ">>>" : "$"
                        color: Theme.t3
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(13)
                    }
                    Label {
                        Layout.fillWidth: true
                        text: r.row.input
                        color: Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(13)
                        wrapMode: Text.WrapAnywhere
                    }
                    Label {
                        visible: r.row.excludeFromContext === true
                        text: "not in context"
                        color: Theme.t3
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                    }
                }
                // All of it, scrolled past 288 px (the web's `max-h-72`): its end, where a failing test says why, was
                // cut off at 30 lines.
                Flickable {
                    id: shellOutput
                    Layout.fillWidth: true
                    visible: shellText.text !== ""
                    implicitHeight: Math.min(288, shellText.implicitHeight)
                    contentHeight: shellText.implicitHeight
                    boundsBehavior: Flickable.StopAtBounds
                    interactive: contentHeight > height
                    clip: true
                    SmoothScroll {}
                    ScrollBar.vertical: AppScrollBar { policy: shellOutput.interactive ? ScrollBar.AsNeeded : ScrollBar.AlwaysOff }
                    TextEdit {
                        id: shellText
                        width: shellOutput.width
                        // Its trailing newline drew an empty line above the ending (the web's `trimEnd`).
                        text: (r.row.output || "").replace(/\s+$/, "")
                        textFormat: TextEdit.PlainText
                        readOnly: true
                        selectByMouse: true
                        color: Theme.t2
                        selectionColor: Theme.accentFill
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                        wrapMode: TextEdit.WrapAnywhere
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    readonly property bool failed: !r.row.running && !r.row.cancelled
                                                   && r.row.exitCode !== null && r.row.exitCode !== undefined && r.row.exitCode !== 0
                    Label {
                        text: (r.row.running ? "running…"
                            : r.row.cancelled ? "cancelled"
                            : r.row.exitCode === null || r.row.exitCode === undefined ? "ended"
                            : "exit " + r.row.exitCode) + (r.row.truncated ? " · output cut short" : "")
                        color: parent.failed ? Theme.bad : Theme.t3
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(12)
                    }
                    // The chat's windows bring a long output cut to its head and tail.
                    WholeEntry { id: shellWhole; cut: r.row.cutEntry ?? ""; session: view.session }
                    AppButton {
                        visible: (r.row.cutEntry ?? "") !== ""
                        text: shellWhole.unread ? "Could not read it: try again" : shellWhole.reading ? "Reading…" : "Show all output"
                        enabled: !shellWhole.reading || shellWhole.unread
                        onClicked: shellWhole.reading ? shellWhole.read() : shellWhole.open = true
                    }
                    Item { Layout.fillWidth: true }
                    // omp can stop a running `!` command; a `$` run has no stop in omp's host.
                    AppButton {
                        visible: r.row.running && r.row.method === "bash"
                        text: "Stop"
                        Accessible.name: "Stop the command"
                        onClicked: view.session.stopShell()
                    }
                }
            }
        }
    }

    // A note: one line of its own.
    Component {
        id: lineRow
        Label {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            wrapMode: Text.Wrap
            horizontalAlignment: r.row.kind === "note" ? Text.AlignHCenter : Text.AlignLeft
            text: r.row.text || ""
            color: Theme.t3
            font.pixelSize: Theme.px(13)
        }
    }

    // A sign-in that is missing: a turn that stopped for it, or a notice.
    Component {
        id: signedOutRow
        SignedOutRow {
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            what: row.signedOut || what
            stopped: row.kind === "failure"
            tries: row.tries || 1
            back: stopped && row.latest !== true ? null : signBack
            onRetry: view.session.send("/retry", false)
            onSwitchModel: modelChip.clicked()
            onDismiss: view.session.dismissNotice(row.id)
        }
    }
    SignBack {
        id: signBack
        session: view.session
        modelProvider: view.session.model === "" ? "" : JSON.parse(view.session.model).provider
    }

    // A request that failed, with what to do about it (`FailureRow.qml`).
    Component {
        id: failureRow
        FailureRow {
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            error: row.text || ""
            latest: row.latest === true
            tries: row.tries || 1
            continuesAt: view.status !== null ? view.status.continuesAt : null
            onRetry: view.session.send("/retry", false)
            onDontContinue: view.session.cancelContinue()
            onSwitchModel: modelChip.clicked()
        }
    }

    // A notice, as the web's `NoticeRow`: one of omp's status lines too long for a toast is one dim line that shows all of
    // it on a click; anything else (a command's output, an error) a box with its words and × to dismiss it.
    Component {
        id: noticeRow
        Item {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            implicitHeight: r.row.level === "status" ? statusLine.implicitHeight : box.implicitHeight
            property bool whole: false
            // The services this chat started: Open asks for a one-time link into one, on this computer, and opens that. One
            // that has stopped leaves the row.
            readonly property var services: r.row.services ?? []
            /** The share whose link is asked for. */
            property string opening: ""
            Connections {
                target: r.services.length === 0 ? null : view.session
                function onShareLinkMade(id, url, ended) {
                    if (id !== r.opening) return
                    r.opening = ""
                    if (url !== "") Qt.openUrlExternally(url)
                    else if (!ended) view.say("Could not open it: the server made no link. Try again.")
                }
            }
            Label {
                id: statusLine
                visible: r.row.level === "status"
                width: parent.width
                text: r.row.text || ""
                color: statusHover.hovered ? Theme.t2 : Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: r.whole ? Text.Wrap : Text.NoWrap
                elide: r.whole ? Text.ElideNone : Text.ElideRight
                maximumLineCount: r.whole ? 1000 : 1
                HoverHandler { id: statusHover }
                TapHandler { onTapped: r.whole = !r.whole }
            }
            Rectangle {
                id: box
                visible: r.row.level !== "status"
                width: parent.width
                implicitHeight: Math.max(words.implicitHeight, 24) + 18
                radius: Theme.radius(8)
                color: Theme.raise
                border.color: Theme.l2
                Accessible.role: r.row.level === "error" ? Accessible.AlertMessage : Accessible.StaticText
                TextEdit {
                    id: words
                    // 8 by 12 inside its 1 px border.
                    x: 13
                    y: 9
                    width: parent.width - 52 - (r.services.length === 0 ? 0 : serviceLinks.width + 8)
                    readOnly: true
                    selectByMouse: true
                    wrapMode: TextEdit.Wrap
                    textFormat: TextEdit.PlainText
                    text: r.row.text || ""
                    color: r.row.level === "output" ? Theme.t2 : r.row.level === "warning" ? Theme.warn
                        : r.row.level === "error" ? Theme.bad : Theme.t1
                    font.family: r.row.level === "output" ? Theme.mono : Theme.sans
                    font.pixelSize: r.row.level === "output" ? Theme.px(12) : Theme.px(13)
                    selectionColor: Theme.accentFill
                }
                Row {
                    id: serviceLinks
                    anchors.right: dismissNotice.left
                    anchors.rightMargin: 4
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 4
                    Repeater {
                        model: r.services
                        PanelButton {
                            required property var modelData
                            shape: "external-link"
                            text: r.services.length === 1 ? "Open" : modelData.port
                            Accessible.name: r.services.length === 1 ? "Open" : "Open port " + modelData.port
                            enabled: r.opening === "" && view.session.state === "connected"
                            onClicked: {
                                r.opening = modelData.id
                                view.session.makeShareLink(modelData.id)
                            }
                        }
                    }
                }
                ToolButton {
                    id: dismissNotice
                    anchors.right: parent.right
                    anchors.top: parent.top
                    anchors.margins: 4
                    width: 24
                    height: 24
                    Accessible.name: "Dismiss"
                    onClicked: view.session.dismissNotice(r.row.id)
                    contentItem: Item {
                        Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: dismissNotice.hovered ? Theme.t1 : Theme.t3 }
                    }
                    background: Rectangle { radius: Theme.radius(5); color: dismissNotice.hovered ? Theme.l1 : "transparent" }
                }
            }
        }
    }

    // One of omp's messages it shows, or a notice the app or a program put into the chat (`Note` and `JobNotice` of the
    // web app's transcript): its heading (a kind not known shows its type as a chip), processes a launch ended, and its
    // words; one longer than a short line starts folded to its heading and its first line, and a click opens it. A
    // finished background job shows its rows, and folds out what it delivered.
    Component {
        id: customRow
        ColumnLayout {
            id: r
            readonly property var row: parent ? parent.row : ({})
            readonly property bool job: r.row.jobs !== undefined && r.row.jobs.length > 0
            // Kept by the view, as a step's: the row is made anew when it comes back into sight.
            readonly property string openKey: "notice:" + (r.row.key ?? "")
            readonly property bool open: view.callOpen(openKey)
            readonly property WholeEntry rest: WholeEntry { cut: r.row.cut ?? ""; open: r.open; session: view.session }
            width: parent ? parent.width : 0
            spacing: 4
            RowLayout {
                Layout.fillWidth: true
                // 1.6 of its 12 px, as the web's row.
                Layout.minimumHeight: Theme.px(19)
                spacing: 6
                Label {
                    visible: r.row.chip !== ""
                    text: r.row.chip
                    color: Theme.t2
                    font.pixelSize: Theme.px(11)
                    font.family: Theme.mono
                    leftPadding: 5
                    rightPadding: 5
                    background: Rectangle { radius: 3; color: Theme.l2 }
                }
                Icon { visible: r.row.folds; shape: "chevron-right"; size: 11; rotation: r.open ? 90 : 0; color: Theme.t3 }
                // The heading in the text's colour, semibold (`.tr-note-head`); folded, its first line's start muted after it,
                // brighter while the pointer is over it (`.tr-note-start`).
                Label {
                    visible: !r.job && (r.row.folds || r.row.chip === "")
                    text: r.row.heading ?? ""
                    color: Theme.t1
                    font.pixelSize: Theme.px(12)
                    font.weight: Font.DemiBold
                }
                Label {
                    Layout.fillWidth: true
                    visible: !r.job && r.row.folds && !r.open
                    text: r.row.start
                    color: noteHover.hovered ? Theme.t1 : Theme.t2
                    font.pixelSize: Theme.px(12)
                    elide: Text.ElideRight
                }
                // A finished job's rows: what happened, its type and id, how long it ran.
                ColumnLayout {
                    Layout.fillWidth: true
                    visible: r.job
                    spacing: 2
                    Repeater {
                        model: r.job ? r.row.jobs : []
                        // A job's row (`.tr-job-row`): its mark in the state's colour, the words muted (red when it failed),
                        // its type in faint mono, its id in the accent's mono, how long it ran in faint mono.
                        RowLayout {
                            id: jobRow
                            required property var modelData
                            Layout.fillWidth: true
                            spacing: 6
                            readonly property bool failed: modelData.tone === "err"
                            Icon {
                                shape: jobRow.failed ? "x" : "check"
                                size: 12
                                color: jobRow.failed ? Theme.bad : jobRow.modelData.tone === "muted" ? Theme.t3 : Theme.ok
                            }
                            Label {
                                text: jobRow.modelData.text
                                color: jobRow.failed ? Theme.bad : noteHover.hovered ? Theme.t1 : Theme.t2
                                font.pixelSize: Theme.px(12)
                            }
                            Label {
                                text: "[" + jobRow.modelData.type + "]"
                                color: Theme.t3
                                font.family: Theme.mono
                                font.pixelSize: Theme.px(11)
                            }
                            Label {
                                text: jobRow.modelData.jobId
                                color: Theme.accentInk
                                font.family: Theme.mono
                                font.pixelSize: Theme.px(11)
                            }
                            Label {
                                Layout.fillWidth: true
                                visible: jobRow.modelData.duration !== undefined
                                text: "(" + jobRow.modelData.duration + ")"
                                color: Theme.t3
                                font.family: Theme.mono
                                font.pixelSize: Theme.px(11)
                                elide: Text.ElideRight
                            }
                        }
                    }
                }
                TapHandler { enabled: r.row.folds; onTapped: view.toggleCall(r.openKey) }
                HoverHandler { id: noteHover; enabled: r.row.folds; cursorShape: Qt.PointingHandCursor }
            }
            Repeater {
                model: r.row.rows ?? []
                RowLayout {
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 4
                    readonly property color tone: modelData.tone === "err" ? Theme.bad : Theme.t2
                    Icon { shape: modelData.tone === "err" ? "x" : "check"; size: 12; color: parent.tone }
                    Label {
                        Layout.fillWidth: true
                        text: modelData.text + "  " + modelData.name
                              + (modelData.exit !== undefined ? "  (exit " + modelData.exit + ")" : "")
                              + (modelData.duration !== undefined ? "  (" + modelData.duration + ")" : "")
                        color: parent.tone
                        font.pixelSize: Theme.px(12)
                    }
                }
            }
            MarkdownText {
                Layout.fillWidth: true
                visible: !r.job && r.row.body !== "" && (!r.row.folds || r.open)
                markdown: r.job ? "" : r.row.body
                knownIds: view.knownIds
                folder: view.chatFolder
                session: view.filesSession
                color: Theme.t2
                fontSize: Theme.px(13)
                onOpenThread: (id) => view.openThread(id)
                onAnchorAt: (item, y) => view.reveal(item, y)
                onSaid: (text) => view.say(text)
            }
            // What the job delivered, opened (`.tr-job-body`): muted mono beside a line of the border, 15 px in.
            RowLayout {
                Layout.fillWidth: true
                Layout.leftMargin: 15
                Layout.topMargin: 4
                visible: r.job && r.open && r.row.delivered !== ""
                spacing: 0
                Rectangle { Layout.fillHeight: true; Layout.preferredWidth: 2; color: Theme.l2 }
                TextEdit {
                    id: delivered
                    Layout.fillWidth: true
                    Layout.maximumHeight: 320
                    leftPadding: 10
                    rightPadding: 10
                    topPadding: 6
                    bottomPadding: 6
                    readOnly: true
                    selectByMouse: true
                    wrapMode: Text.Wrap
                    textFormat: TextEdit.PlainText
                    text: r.row.delivered ?? ""
                    color: Theme.t2
                    font.family: Theme.mono
                    font.pixelSize: Math.round(Theme.fine(11.5))
                    font.letterSpacing: Theme.tight(Theme.fine(11.5), true)
                    clip: true
                }
            }
        }
    }

    // A line across the transcript (compacted, a branch summary) or a small marker (the model or thinking level
    // changed), as the web app's dividers and markers.
    Component {
        id: dividerRow
        RowLayout {
            id: r
            readonly property var row: parent ? parent.row : ({})
            width: parent ? parent.width : 0
            spacing: 8
            Rectangle { Layout.fillWidth: true; visible: r.row.kind === "divider"; implicitHeight: 1; color: Theme.l2 }
            Label {
                Layout.alignment: r.row.kind === "divider" ? Qt.AlignHCenter : Qt.AlignLeft
                Layout.preferredHeight: Theme.px(19)
                verticalAlignment: Text.AlignVCenter
                text: r.row.text
                color: Theme.t3
                font.family: r.row.kind === "divider" ? Theme.sans : Theme.mono
                font.pixelSize: Theme.px(12)
                ToolTip.visible: (r.row.title ?? "") !== "" && dividerHover.hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: r.row.title ?? ""
                HoverHandler { id: dividerHover }
            }
            Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: r.row.kind === "divider" ? Theme.l2 : "transparent" }
        }
    }

    // A message's small button: its sign, its words as a tooltip and for screen readers. "copy" is drawn (two
    // overlapping sheets, the web app's icon): no font on a plain desktop has a sign for it.
    /** Keys and what they do, as the web's hint rows: each key in a bordered mono chip, its words after it, 16 px apart. */
    component KeyHints: Flow {
        property var hints: []
        /** As wide as all of them on one line. */
        readonly property real whole: {
            let sum = 0
            for (const hint of children) if (hint.width > 0) sum += hint.width + spacing
            return Math.ceil(sum - spacing)
        }
        spacing: 16
        Repeater {
            model: parent.hints
            Row {
                required property var modelData
                spacing: 3
                Rectangle {
                    width: hintKey.implicitWidth + 10
                    height: hintKey.implicitHeight + 2
                    radius: Theme.radius(3)
                    color: "transparent"
                    border.color: Theme.l2
                    Label {
                        id: hintKey
                        anchors.centerIn: parent
                        text: parent.parent.modelData[0]
                        color: Theme.t2
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(11)
                    }
                }
                Label {
                    anchors.verticalCenter: parent.verticalCenter
                    text: parent.modelData[1]
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                }
            }
        }
    }

    component MessageButton: ToolButton {
        id: action
        /** The web's icon (`Icon.qml`): "copy", "check", "pencil". */
        property string shape: ""
        property string label: ""
        // The web's `icon-xs` ghost button: 24 px, a 12 px icon.
        implicitWidth: 24
        implicitHeight: 24
        Accessible.name: label
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: label
        contentItem: Item {
            Icon { anchors.centerIn: parent; shape: action.shape; size: 12; color: action.hovered ? Theme.t1 : Theme.t3 }
        }
        background: Rectangle { radius: Theme.radius(6); color: action.hovered ? Theme.l1 : "transparent" }
    }
}
