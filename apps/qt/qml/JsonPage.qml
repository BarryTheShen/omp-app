import QtQuick
import QtQuick.Controls
import app.omp.desktop
import "segments.mjs" as Seg

// A JSON file as lines whose objects and lists fold (the phone's `JsonPane.tsx`; the web's editor folds its source), of the
// lines the session read (`viewedParts`): a long file opens on what its outermost one holds, and only the lines in view are
// made. A press on a line that begins an object or a list folds it, as Right, Left, Enter and Space do. A long value is
// cut, and a press shows more of it. Ctrl+C and a line's menu copy its value.
Item {
    id: page
    required property var session
    required property string name
    /** `{count, piece, pieces, holders: [[line, the line it ends on, how many it holds, folded at first]]}`; each piece
     *  the JSON of `piece` lines, `[depth, name, value, comma]`. */
    required property var parts
    /** The theme's colours of a source. */
    required property var colours

    /** As much of a value as its line shows, and once it is pressed. */
    readonly property int shortest: 300
    readonly property int longest: 20000

    /** The parts on the screen, with the pieces of them that were read (`held`). */
    property var shown: null
    /** Of each line that begins an object or a list the line it ends on, and how many it holds; 0 of any other. By their
     *  numbers: this engine's `Map` and `Set` look through all they have. */
    property var ends: []
    property var holds: []
    /** 1 of a line whose object or list is folded. */
    property var folded: []
    /** The long values that are shown longer, by their lines. */
    property var opened: ({})

    onPartsChanged: take()
    Component.onCompleted: take()
    function take() {
        if (shown !== null && shown.of === parts) return
        // A file that is written to is read anew. As far as its objects and lists begin where they did, they stay as the
        // reader left them, and so does the place.
        const [before, now, was] = [shown?.holders ?? [], parts?.holders ?? [], folded]
        const [top, current] = [list.indexAt(1, list.contentY), list.currentIndex]
        const count = parts?.count ?? 0
        const [last, held, shut] = [new Int32Array(count), new Int32Array(count), new Uint8Array(count)]
        let same = true
        for (let index = 0; index < now.length; index++) {
            const each = now[index]
            const at = each[0]
            same = same && before[index]?.[0] === at
            last[at] = each[1]
            held[at] = each[2]
            shut[at] = (same ? was[at] === 1 : each[3]) ? 1 : 0
        }
        rows.clear()
        shown = parts === null ? null : Object.assign({ of: parts, held: [] }, parts)
        ends = last
        holds = held
        folded = shut
        opened = {}
        rows.append(inView(0, count - 1))
        if (top > 0) list.positionViewAtIndex(Math.min(top, rows.count - 1), ListView.Beginning)
        list.currentIndex = Math.min(current, rows.count - 1)
    }
    function lineAt(at) {
        if (shown === null || at >= shown.count) return [0, null, "", false]
        const piece = Math.floor(at / shown.piece)
        const lines = shown.held[piece] ?? (shown.held[piece] = JSON.parse(shown.pieces[piece]))
        return lines[at % shown.piece]
    }
    /** The lines from `from` to `to` that no fold holds back. */
    function inView(from, to) {
        const lines = []
        for (let at = from; at <= to; at++) {
            lines.push({ at: at })
            if (folded[at] === 1) at = ends[at]
        }
        return lines
    }
    /** Folds what begins on the line at `place` of the list, or opens it: as it `is`, or the other way round. */
    function toggle(place, is) {
        if (place < 0 || place >= rows.count) return
        const at = rows.get(place).at
        const end = ends[at]
        if (end === 0 || (folded[at] === 1) === is) return
        const inside = inView(at + 1, end)
        if (folded[at] === 1) rows.insert(place + 1, inside)
        else rows.remove(place + 1, inside.length)
        folded[at] = 1 - folded[at]
        foldedChanged()
    }
    function press(place) {
        const at = rows.get(place)?.at
        if (at === undefined) return
        if (ends[at] > 0) toggle(place, null)
        else if (lineAt(at)[2].length > shortest) {
            opened[at] = opened[at] !== true
            openedChanged()
        }
    }
    /** What a line's menu copies: a text as it reads, any other value as it is written, an object or a list with all it holds. */
    function valueAt(at) {
        const [first, , value] = lineAt(at)
        const end = ends[at]
        if (end === 0) return value.startsWith('"') ? JSON.parse(value) : value
        const lines = [value]
        for (let each = at + 1; each <= end; each++) {
            const [depth, name, value, comma] = lineAt(each)
            lines.push("  ".repeat(depth - first) + (name === null ? "" : name + ": ") + value + (comma && each < end ? "," : ""))
        }
        return lines.join("\n")
    }
    function copy(place) {
        const at = rows.get(place)?.at
        if (at !== undefined) session.copyText(valueAt(at))
    }
    readonly property var count: (number) => Number(number).toLocaleString(Qt.locale(), "f", 0)
    /** A line's words with their colours (`Seg.codeHtml`'s runs). */
    function runsAt(at) {
        const [, name, value, comma] = lineAt(at)
        const most = opened[at] === true ? longest : shortest
        const runs = name === null ? [] : [["property", name.slice(0, shortest)], ["", ": "]]
        runs.push([value.startsWith('"') ? "string" : /^(?:[-\d]|(?:true|false|null)$)/.test(value) ? "number" : "", value.slice(0, most)])
        if (value.length > most) runs.push(["more", "\u2026 " + count(value.length - most) + " more letters"])
        if (folded[at] !== 1) return comma ? [...runs, ["", ","]] : runs
        const last = lineAt(ends[at])
        const what = (value === "{" ? "key" : "item") + (holds[at] === 1 ? "" : "s")
        return [...runs, ["more", " " + count(holds[at]) + " " + what + " "], ["", last[2] + (last[3] ? "," : "")]]
    }

    ListModel { id: rows }
    Label {
        visible: page.shown !== null && list.count === 0
        x: 12
        y: 12
        width: parent.width - 24
        text: page.shown !== null && page.shown.unread === true ? "This text is not JSON as it stands. Source shows what is in the file."
            : "This file is empty."
        color: Theme.t3
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
    }
    ListView {
        id: list
        anchors.fill: parent
        SmoothScroll {}
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: rows
        topMargin: 4
        bottomMargin: 4
        activeFocusOnTab: count > 0
        highlightMoveDuration: 0
        ScrollBar.vertical: AppScrollBar {}
        Accessible.role: Accessible.Tree
        Accessible.name: page.name + ", folds"
        Keys.onPressed: (event) => {
            const key = event.key
            if (key === Qt.Key_Right) page.toggle(currentIndex, false)
            else if (key === Qt.Key_Left) page.toggle(currentIndex, true)
            else if (key === Qt.Key_Return || key === Qt.Key_Enter || key === Qt.Key_Space) page.press(currentIndex)
            else if (key === Qt.Key_Home) currentIndex = 0
            else if (key === Qt.Key_End) currentIndex = count - 1
            else if (event.matches(StandardKey.Copy)) page.copy(currentIndex)
            else return
            event.accepted = true
        }
        delegate: AbstractButton {
            id: line
            required property int index
            required property int at
            readonly property bool holds: page.ends[at] > 0
            readonly property bool shut: page.folded[at] === 1
            readonly property real start: 6 + Math.min(page.lineAt(at)[0], 24) * Theme.px(14)
            readonly property var runs: page.runsAt(at)
            width: list.width
            height: words.height + 2
            hoverEnabled: true
            focusPolicy: Qt.NoFocus
            Accessible.role: Accessible.TreeItem
            Accessible.name: runs.map((run) => run[1]).join("")
            Accessible.description: holds ? (shut ? "collapsed" : "expanded") : ""
            onClicked: {
                list.currentIndex = index
                list.forceActiveFocus(Qt.MouseFocusReason)
                page.press(index)
            }
            background: Rectangle {
                color: list.activeFocus && list.currentIndex === line.index ? Theme.l2 : line.holds && line.hovered ? Theme.l1 : "transparent"
            }
            contentItem: Item {
                Icon {
                    visible: line.holds
                    x: line.start
                    y: 1 + (Theme.px(13) * 1.4 - height) / 2
                    shape: line.shut ? "chevron-right" : "chevron-down"
                    size: 14
                    color: Theme.t3
                }
                Text {
                    id: words
                    x: line.start + 18
                    y: 1
                    width: Math.max(0, line.width - x - 12)
                    text: '<p style="margin:0; line-height:' + Theme.px(13) * 1.4 + 'px;">'
                        + Seg.codeHtml(line.runs, "", Object.assign({ "more": Theme.t3 }, page.colours)) + "</p>"
                    textFormat: Text.RichText
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(13)
                    wrapMode: Text.Wrap
                }
            }
            TapHandler {
                acceptedDevices: Theme.pointers
                acceptedButtons: Qt.RightButton
                onTapped: {
                    list.currentIndex = line.index
                    menu.popup()
                }
            }
        }
    }
    AppMenu {
        id: menu
        AppMenuItem {
            text: "Copy value"
            onTriggered: page.copy(list.currentIndex)
        }
    }
}
