import QtQuick
import app.omp.desktop
import "mdblocks.mjs" as Md

// The chips behind the code spans of `words` (a rich text, from `html`): filled and outlined as the web's `.tr-md code`,
// which Qt's rich text cannot draw round words. Under the words, so their selection shows over it. And the formulas in
// the words, which are pictures: drawn before the words are shown (`src/formulas.rs`).
Item {
    id: chips
    required property TextEdit words
    required property string html
    readonly property var codes: Md.codesIn(html)
    property var found: []
    z: -1

    function measure() {
        const next = [], all = codes.length === 0 ? "" : words.getText(0, words.length)
        let from = 0
        for (const code of codes) {
            const start = all.indexOf(code, from)
            if (start === -1) continue
            from = start + code.length
            let first = words.positionToRectangle(start), last = first, wide = 0
            for (let at = start + 1; at <= from; at++) {
                const here = words.positionToRectangle(at)
                // One that goes on in the next line is a chip in each.
                if (here.y !== last.y) {
                    next.push({ x: first.x, right: last.x + wide, y: first.y, height: first.height })
                    first = here
                } else wide = here.x - last.x
                last = here
            }
            if (last.x > first.x) next.push({ x: first.x, right: last.x, y: first.y, height: first.height })
        }
        if (next.length > 0 || found.length > 0) found = next
    }
    function draw() { if (html.includes("<img ")) Formulas.draw(words.textDocument) }
    // The words are set from the same `html`, before or after this: whichever comes last finds both.
    onHtmlChanged: draw()
    Component.onCompleted: { draw(); measure() }
    Connections {
        target: chips.words
        function onTextChanged() { chips.draw() }
    }
    Connections {
        target: chips.words
        enabled: chips.codes.length > 0 || chips.found.length > 0
        function onTextChanged() { Qt.callLater(chips.measure) }
        function onContentSizeChanged() { Qt.callLater(chips.measure) }
        function onWidthChanged() { Qt.callLater(chips.measure) }
    }

    Repeater {
        model: chips.found
        delegate: Rectangle {
            required property var modelData
            x: modelData.x
            y: modelData.y + (modelData.height - height) / 2
            width: modelData.right - modelData.x
            height: Math.round(chips.words.font.pixelSize * 0.86 * 1.3) + 4
            radius: Theme.radius(5)
            color: Theme.card
            border.color: Theme.over(Theme.card, Theme.l2)
        }
    }
}
