import QtQuick
import "triggers.mjs" as Triggers

// A box's `/` and `@` menu, the message box's and Workbench's alike (the web's `useComposerMenu`): omp's commands while
// the text starts with `/`, where the box runs them; the folder's files and omp's extensions' rows (a note app's pages,
// say) while the caret is in an `@` mention. A mention of words with spaces (`@lecture 3`) stays open while rows match
// and ends once nothing does, so a sentence after an `@` is only text. Esc puts the menu away until the caret leaves
// that trigger.
Item {
    id: menu
    required property var session
    /** The text field, and the references it keeps whole (`WholePointers.qml`). */
    required property var box
    required property var pointers
    /** Tells what this box asked the extensions from what another did. */
    required property string name
    /** Whether `/` lists omp's commands here. */
    property bool commands: false
    /** Whether the box is the one that has the keys. */
    property bool listening: true
    /** The text is to go as it is: Enter on what turned out to be no command, or pressed twice on one still being read. */
    signal sends(bool followUp)

    readonly property var found: {
        if (!listening) return null
        const at = Triggers.findTrigger(box.text, box.cursorPosition, pointers.known)
        return at !== null && at.kind === "command" && !commands ? null : at
    }
    /** A mention of words whose answers found nothing: closed, and not searched, while more is typed after those words. */
    property var ended: null
    readonly property var trigger: Triggers.stillEnded(ended, found) ? null : found
    readonly property string triggerId: trigger === null ? "" : trigger.kind + ":" + trigger.start
    property string dismissed: ""
    readonly property bool wanted: trigger !== null && triggerId !== dismissed
    readonly property var mention: wanted && trigger.kind === "file" ? trigger : null
    /** What the folder is searched for, with the place it is for; and what the extensions are asked. */
    readonly property string filesAsk: mention === null ? "" : mention.start + ":" + mention.query.trim()
    readonly property string rowsAsk: mention === null ? "" : JSON.stringify({
        name: menu.name,
        start: mention.start,
        asked: Triggers.askedAs(box.text, box.cursorPosition, mention),
        box: { text: box.text, caret: box.cursorPosition }
    })
    property string filesAsked: ""
    property string rowsAsked: ""

    readonly property var commandList: {
        try {
            return !commands || session.commands === "" ? null : Triggers.withBtwCommand(JSON.parse(session.commands))
        } catch (error) {
            return []
        }
    }
    /** The commands were never listed in this folder and are still on their way: Enter waits for the one they bring. */
    readonly property bool reading: wanted && trigger.kind === "command" && commandList === null
    /** The command waited for: the text it was typed as, and what Enter does with it once it is there. */
    property var coming: null
    function takeWhenRead(mode) {
        if (coming !== null && coming.text === box.text) {
            coming = Object.assign({}, coming, { again: mode })
            return
        }
        coming = { text: box.text, unknown: mode, again: null }
        if (session.commands === "") session.readCommands(false)
    }
    onCommandListChanged: if (commandList !== null && coming !== null) Qt.callLater(menu.commandsCame)
    function commandsCame() {
        const meant = coming
        coming = null
        if (meant === null || meant.text !== box.text) return
        const row = trigger === null || trigger.kind !== "command" ? undefined : Triggers.menuRows(trigger, commandList, [], [])[0]
        if (row !== undefined) put(Triggers.takeRow(box.text, trigger, row))
        const mode = row === undefined ? meant.unknown : meant.again
        if (mode !== null) menu.sends(mode)
    }
    // Read once the chat has stood for a while, so the first `/` in a folder new to this computer has them.
    Timer {
        interval: 3000
        running: menu.commands && menu.session !== null && menu.session.state === "connected" && menu.session.commands === ""
        onTriggered: menu.session.readCommands(true)
    }
    /** The folder's files found (`{start, query, found}`), and the extensions' rows (`{start, asked, box, rows}`). */
    property var files: null
    property var extension: null
    /** What a bare `@` listed last in this folder, shown until the first answer. */
    property var kept: []
    readonly property var rows: {
        if (!wanted) return []
        if (mention === null) return Triggers.menuRows(trigger, commandList, [], [])
        const now = { text: box.text, caret: box.cursorPosition }
        return Triggers.menuRows(mention, [], Triggers.listedFiles(mention, files, kept), Triggers.offeredRows(extension, mention.start, now))
    }
    /** Both answers for this mention as typed now are in. */
    readonly property bool answered: mention !== null && files !== null && files.start === mention.start
        && files.query === mention.query.trim() && extension !== null && extension.start === mention.start
        && extension.box.text === box.text && extension.box.caret === box.cursorPosition
    /** Words with spaces that nothing matches: the menu is closed, and ends once both answers are in. */
    readonly property bool nothing: mention !== null && mention.form === "spaced" && rows.length === 0
    readonly property bool open: wanted && !nothing
    property int active: 0
    readonly property var words: open
        ? Triggers.menuWords(trigger, commandList, mention !== null && (files === null || files.query !== mention.query.trim()), rows)
        : ({ label: "", empty: "" })

    onFoundChanged: if (ended !== null && !Triggers.stillEnded(ended, found)) ended = null
    onTriggerIdChanged: {
        active = 0
        if (dismissed !== "" && triggerId !== dismissed) dismissed = ""
    }
    // Another list starts at its first row.
    readonly property string rowKeys: rows.map((row) => row.key).join("\n")
    onRowKeysChanged: active = 0
    // Once what changed has settled: a property here follows the text and the caret, which change one after the other.
    onNothingChanged: Qt.callLater(menu.settle)
    onAnsweredChanged: Qt.callLater(menu.settle)
    function settle() {
        if (!answered) return
        if (waiting !== null) {
            const meant = waiting
            waiting = null
            if (meant.text !== box.text || meant.caret !== box.cursorPosition) return
            const row = rows.find((each) => each.kind === meant.row.kind && each.label === meant.row.label && each.detail === meant.row.detail)
            if (row !== undefined) put(Triggers.takeRow(box.text, trigger, row))
            return
        }
        if (nothing) ended = { start: mention.start, query: mention.query }
    }

    onWantedChanged: {
        if (!wanted) return
        if (trigger.kind === "file") kept = JSON.parse(session.keptFiles())
        else if (session.commands === "" || session.commands === "[]") session.readCommands(false)
    }
    onFilesAskChanged: pause.restart()
    onRowsAskChanged: pause.restart()
    Timer {
        id: pause
        interval: 120
        onTriggered: menu.ask()
    }
    /** Asks for what is typed now, once for each. */
    function ask() {
        pause.stop()
        if (mention === null) {
            filesAsked = ""
            rowsAsked = ""
            return
        }
        if (filesAsk !== filesAsked) {
            filesAsked = filesAsk
            filesCame()
            session.searchFiles(mention.query.trim())
        }
        if (rowsAsk !== rowsAsked) {
            rowsAsked = rowsAsk
            session.askExtensions(rowsAsk)
        }
    }
    function filesCame() {
        if (mention === null || session.foundFiles === "") return
        const answer = JSON.parse(session.foundFiles)
        if (filesAsked === mention.start + ":" + answer.query)
            files = { start: mention.start, query: answer.query, found: answer.found }
    }
    Connections {
        target: menu.session
        // Another chat, maybe in another folder: what was found is not its own.
        function onChatSwitched() {
            menu.files = null
            menu.extension = null
            menu.coming = null
        }
        function onFoundFilesChanged() { menu.filesCame() }
        function onExtensionRows(answer) {
            const came = JSON.parse(answer)
            if (came.name === menu.name) menu.extension = came
        }
    }

    function move(step) {
        if (rows.length > 0) active = (active + step + rows.length) % rows.length
    }
    function dismiss() { dismissed = triggerId }
    /** A row of words with spaces taken before its answer came: put in once the answer still has it. */
    property var waiting: null
    /**
     * Takes a row into the box. Words with spaces whose answer is still coming are asked at once, and the row goes in only
     * if the answer has it, so a quick Enter after a sentence never puts a row from before in place of what was typed.
     */
    function take(index) {
        const row = rows[index]
        if (row === undefined) return
        if (mention !== null && mention.form === "spaced" && !answered) {
            waiting = { row: row, text: box.text, caret: box.cursorPosition }
            ask()
            return
        }
        put(Triggers.takeRow(box.text, trigger, row))
    }
    function put(next) {
        const shown = pointers.learn(next)
        box.text = shown.text
        box.cursorPosition = shown.caret
        box.forceActiveFocus()
    }
}
