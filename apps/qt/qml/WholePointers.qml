import QtQuick
import "boxtokens.mjs" as Tokens
import "mentions.mjs" as Mentions

// What a message box points to, as one block each: a picture's `[Image #N, WxH]`, a secret's placeholder, a file or an
// extension's row (a note app's page) from the `@` menu. Each is drawn as a chip behind the box's own text, deleted, selected and stepped over whole, and nothing is
// typed inside one (the web's `boxMarks.tsx` and `boxTokens.ts`). Put it inside the box's text field, as its `box`.
Item {
    id: pointers
    /** The text field it guards and stands behind. */
    required property var box
    /** The mentions the box put in itself (`@src/app.ts`, `@Birthday menu`); others are plain text. */
    property var known: []
    /** The link each label of an extension's mention stands for (`mentions.mjs`): the text goes out with it. */
    property var links: ({})
    /** The text before the edit under way, and whether a change is this item's own. */
    property string before: ""
    property bool mending: false
    /** Where the caret was, to know which way it moved. */
    property var lastCaret: null

    z: -1
    anchors.fill: parent

    readonly property var tokens: Tokens.tokensIn(box.text, known)

    /**
     * What the `@` menu puts in (`{text, caret, mention}`), known before the text has it, so it is a block from its first
     * moment: a file's mention, and an extension's link as its label. The box's new text and caret.
     */
    function learn(next) {
        const short = Mentions.shortenMentions(next.text, next.caret)
        const labels = Object.keys(short.links)
        if (labels.length > 0) links = Object.assign({}, links, short.links)
        const more = labels.concat(next.mention ? [next.mention] : []).filter((label) => known.indexOf(label) < 0)
        if (more.length > 0) known = known.concat(more)
        return short
    }
    /** A text of the box as it goes out: each label its link again. */
    function expanded(text) { return Mentions.expandMentions(text, links) }
    function forget() {
        known = []
        links = ({})
    }

    function mend() {
        if (mending) return
        const text = box.text
        const kept = Tokens.keepWhole(before, text, box.cursorPosition, Tokens.tokensIn(before, known))
        if (kept === null) {
            before = text
            return
        }
        mending = true
        const change = Tokens.changeTo(text, kept.text)
        if (change.removed > 0) box.remove(change.at, change.at + change.removed)
        if (change.put !== "") box.insert(change.at, change.put)
        box.cursorPosition = kept.caret
        before = box.text
        lastCaret = kept.caret
        mending = false
    }
    function snap() {
        if (mending || before !== box.text) return
        const start = box.selectionStart
        const end = box.selectionEnd
        const kept = Tokens.snapSelection(start, end, tokens, lastCaret)
        if (kept.start !== start || kept.end !== end) {
            mending = true
            // The end the caret is at stays the one that moves.
            if (kept.start === kept.end) box.cursorPosition = kept.start
            else if (box.cursorPosition === start) box.select(kept.end, kept.start)
            else box.select(kept.start, kept.end)
            mending = false
        }
        lastCaret = box.cursorPosition
    }
    /**
     * For the box's key handler: Backspace or Delete at a reference's edge selects it first, so the key takes all of it in
     * one step, and Undo brings all of it back.
     */
    function key(event) {
        const back = event.key === Qt.Key_Backspace
        if ((!back && event.key !== Qt.Key_Delete) || box.selectionStart !== box.selectionEnd) return
        const at = box.cursorPosition
        const token = tokens.find((each) => back ? each.start < at && at <= each.end : each.start <= at && at < each.end)
        if (token === undefined) return
        mending = true
        box.select(token.start, token.end)
        mending = false
    }
    Component.onCompleted: before = box.text
    Connections {
        target: pointers.box
        // Text the app puts in (a draft, a message given back) is taken as it is.
        function onTextChanged() { pointers.mend() }
        function onCursorPositionChanged() { pointers.snap() }
        function onSelectedTextChanged() { pointers.snap() }
    }

    /** The chips: one for each line a reference stands on. */
    readonly property var chips: {
        // Placed again when the text wraps elsewhere.
        const wide = box.width + box.contentHeight
        const out = []
        if (wide === 0) return out
        for (const token of tokens) {
            // The text was just emptied or cut: these are the references it had.
            if (token.end > box.length) continue
            let line = null
            for (let at = token.start; at <= token.end; at++) {
                const place = box.positionToRectangle(at)
                if (line === null || place.y !== line.y) {
                    if (line !== null) out.push(line)
                    line = { x: place.x, y: place.y, right: place.x, height: place.height }
                } else line.right = place.x
            }
            if (line !== null) out.push(line)
        }
        return out.filter((line) => line.right > line.x)
    }
    Repeater {
        model: pointers.chips
        delegate: Rectangle {
            required property var modelData
            x: modelData.x - 2
            y: modelData.y
            width: modelData.right - modelData.x + 4
            height: modelData.height
            radius: 4
            color: Theme.accentFill
            opacity: 0.35
        }
    }
}
