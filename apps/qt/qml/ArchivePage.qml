import QtQuick
import QtQuick.Controls
import app.omp.desktop
import "attach.mjs" as Attach
import "filetree.mjs" as Files

// What is inside a ZIP, TAR or TAR.GZ (the web's `ArchiveView.tsx`): its folders and files with their sizes and dates, as
// the server listed them (`viewedParts`); nothing is unpacked. A folder opens and closes with a press, or as in the Files
// panel with Up, Down, Right, Left, Enter and Space.
Item {
    id: archive
    required property string name
    /** `{rows: [[name, size, time, depth, folder]], open, files, names, unpacked, more}`. */
    required property var parts
    /** The folders that are open, by their row. */
    property var open: ({})

    onPartsChanged: begin()
    Component.onCompleted: begin()
    function begin() {
        open = {}
        for (const row of parts?.open ?? []) open[row] = true
        shown.clear()
        shown.append(Files.insideArchive(parts?.rows ?? [], open, -1))
        openChanged()
    }
    /** Opens or closes the folder at `place` of the list: as it `is`, or the other way round. */
    function toggle(place, is) {
        if (place < 0 || place >= shown.count) return
        const row = shown.get(place).row
        if (!parts.rows[row][4] || open[row] === is) return
        if (open[row] === true) {
            delete open[row]
            let end = place + 1
            while (end < shown.count && parts.rows[shown.get(end).row][3] > parts.rows[row][3]) end++
            shown.remove(place + 1, end - place - 1)
        } else {
            open[row] = true
            shown.insert(place + 1, Files.insideArchive(parts.rows, open, row))
        }
        openChanged()
    }

    ListModel { id: shown }
    Label {
        visible: archive.parts !== null && archive.parts.names === 0 && !archive.parts.more
        x: 12
        y: 12
        text: "This archive is empty."
        color: Theme.t3
        font.pixelSize: Theme.px(13)
    }
    ListView {
        id: list
        anchors { left: parent.left; right: parent.right; top: parent.top; bottom: foot.top }
        SmoothScroll {}
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: shown
        activeFocusOnTab: count > 0
        highlightMoveDuration: 0
        ScrollBar.vertical: AppScrollBar {}
        Accessible.role: Accessible.Tree
        Accessible.name: "Inside " + archive.name
        Keys.onPressed: (event) => {
            const key = event.key
            if (key === Qt.Key_Right) archive.toggle(currentIndex, true)
            else if (key === Qt.Key_Left) archive.toggle(currentIndex, undefined)
            else if (key === Qt.Key_Return || key === Qt.Key_Enter || key === Qt.Key_Space) archive.toggle(currentIndex, null)
            else return
            event.accepted = true
        }
        delegate: AbstractButton {
            id: line
            required property int index
            required property int row
            readonly property var facts: archive.parts?.rows[row] ?? ["", 0, 0, 0, false]
            readonly property bool folder: facts[4]
            readonly property bool unfolded: archive.open[row] === true
            width: list.width
            height: Theme.px(28)
            hoverEnabled: true
            focusPolicy: Qt.NoFocus
            Accessible.role: Accessible.TreeItem
            Accessible.name: facts[0]
            Accessible.description: folder ? (unfolded ? "expanded" : "collapsed") : ""
            onClicked: {
                list.currentIndex = index
                list.forceActiveFocus(Qt.MouseFocusReason)
                archive.toggle(index, null)
            }
            background: Rectangle {
                color: list.activeFocus && list.currentIndex === line.index ? Theme.l2 : line.folder && line.hovered ? Theme.l1 : "transparent"
            }
            contentItem: Item {
                readonly property real start: 8 + line.facts[3] * 14
                readonly property bool sized: list.width >= 208
                readonly property bool dated: list.width >= 352
                Icon {
                    visible: line.folder
                    x: parent.start
                    anchors.verticalCenter: parent.verticalCenter
                    shape: line.unfolded ? "chevron-down" : "chevron-right"
                    size: 14
                    color: Theme.t3
                }
                Icon {
                    x: parent.start + 20
                    anchors.verticalCenter: parent.verticalCenter
                    shape: line.folder ? "folder" : "file"
                    size: 16
                    color: Theme.t3
                }
                Label {
                    x: parent.start + 42
                    width: Math.max(0, (parent.sized ? size.x : parent.width) - 6 - x)
                    anchors.verticalCenter: parent.verticalCenter
                    text: line.facts[0]
                    textFormat: Text.PlainText
                    maximumLineCount: 1
                    elide: Text.ElideRight
                    color: Theme.t1
                    font.pixelSize: Theme.body
                    AppTip { visible: line.hovered && parent.truncated; text: line.facts[0] }
                }
                Label {
                    id: size
                    visible: parent.sized
                    x: (parent.dated ? date.x : parent.width - 6) - 6 - width
                    anchors.verticalCenter: parent.verticalCenter
                    text: Attach.sizeText(line.facts[1])
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    font.features: ({ "tnum": 1 })
                }
                Label {
                    id: date
                    visible: parent.dated
                    x: parent.width - 12 - width
                    width: Theme.px(96)
                    anchors.verticalCenter: parent.verticalCenter
                    horizontalAlignment: Text.AlignRight
                    text: line.facts[2] === 0 ? "" : new Date(line.facts[2]).toLocaleDateString(Qt.locale(), "d MMM yyyy")
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    font.features: ({ "tnum": 1 })
                }
            }
        }
    }
    Item {
        id: foot
        anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
        visible: list.count > 0
        height: words.height + 13
        Rectangle { width: parent.width; height: 1; color: Theme.l2 }
        Label {
            id: words
            x: 12
            y: 7
            width: parent.width - 24
            readonly property var said: (number) => Number(number).toLocaleString(Qt.locale(), "f", 0)
            text: archive.parts === null ? ""
                : archive.parts.more ? "The first " + said(archive.parts.names) + " names; there are more."
                : said(archive.parts.files) + (archive.parts.files === 1 ? " file, " : " files, ") + Attach.sizeText(archive.parts.unpacked) + " unpacked."
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
    }
}
