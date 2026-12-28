import QtQuick
import QtQuick.Controls
import app.omp.desktop

// A CSV or TSV file as a table (the web's `TableView.tsx`), of the rows the session read (`viewedParts`): only the rows and
// columns in view are made, and a piece of the rows is read when one of them shows. A press on a column's name puts the
// rows in its order, smallest first, then largest first, then as they are in the file; the session orders them
// (`orderTable`), as the window holds no field longer than its cell.
Item {
    id: sheet
    required property var session
    required property string name
    /** `{head, columns: [[letters, numbers]], total, count, piece, pieces}`. */
    required property var parts
    /** The whole file is read, not only its first part. */
    property bool whole: true

    /** The parts on the screen, with the pieces of them that were read (`held`). */
    property var shown: null
    readonly property int columns: shown === null || shown.unread === true ? 0 : shown.columns.length
    /** Where each column begins, and after them where the last one ends. A column is as wide as the longest of its first fields. */
    readonly property var starts: {
        const by = Theme.px(12) / 12
        const starts = [0]
        for (let at = 0; at < columns; at++)
            starts.push(starts[at] + Math.round(Math.min(320, Math.max(64, shown.columns[at][0] * 7.5 + 24)) * by))
        return starts
    }
    /** The columns in view: from `firstColumn` on, and without `lastColumn`. */
    readonly property int firstColumn: columnAt(rows.contentX)
    readonly property int lastColumn: columns === 0 ? 0 : columnAt(rows.contentX + rows.width - 1) + 1
    function columnAt(x) {
        let low = 0
        let high = columns - 1
        while (low < high) {
            const middle = (low + high + 1) >> 1
            if (starts[middle] <= x) low = middle
            else high = middle - 1
        }
        return low
    }

    function fieldsOf(row) {
        const at = order === null ? row : order[row]
        const piece = Math.floor(at / shown.piece)
        const fields = shown.held[piece] ?? (shown.held[piece] = JSON.parse(shown.pieces[piece]))
        return fields[at % shown.piece]
    }

    /** The column the rows are in the order of, -1 for the file's own; `order`: where each stands in the file. */
    property int sorted: -1
    property bool down: false
    property var order: null
    property bool ordering: false
    onPartsChanged: take()
    Component.onCompleted: take()
    function take() {
        if (shown !== null && shown.of === parts) return
        order = null
        shown = parts === null ? null : Object.assign({ of: parts, held: [] }, parts)
        if (sorted >= columns) sorted = -1
        if (sorted !== -1) ask()
    }
    function press(column) {
        if (sorted !== column) {
            sorted = column
            down = false
        } else if (down) sorted = -1
        else down = true
        rows.contentY = 0
        if (sorted === -1) {
            ordering = false
            order = null
        } else ask()
    }
    function ask() {
        ordering = true
        session.orderTable(sorted, down)
    }
    Connections {
        target: sheet.session
        function onTableOrdered(column, down, places) {
            if (!sheet.ordering || column !== sheet.sorted || down !== sheet.down) return
            sheet.ordering = false
            if (places !== "") sheet.order = JSON.parse(places)
            else sheet.sorted = -1
        }
    }
    WaitProbe { name: "files: a table's order"; screen: "files"; waiting: sheet.ordering }

    /** Brings a column into view. */
    function bring(column) {
        const most = Math.max(0, rows.contentWidth - rows.width)
        if (starts[column] < rows.contentX) rows.contentX = starts[column]
        else if (starts[column + 1] > rows.contentX + rows.width)
            rows.contentX = Math.min(most, starts[column], starts[column + 1] - rows.width)
    }

    Label {
        visible: sheet.columns === 0
        x: 12
        y: 12
        width: parent.width - 24
        text: sheet.shown !== null && sheet.shown.unread === true ? "This table could not be read. Source shows what is in the file."
            : "This table is empty."
        color: Theme.t3
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
    }

    Item {
        id: head
        visible: sheet.columns > 0
        width: parent.width
        height: 32
        clip: true
        KeyedRepeater {
            keyOf: (column) => column
            items: {
                const shown = []
                for (let column = sheet.firstColumn; column < sheet.lastColumn; column++) shown.push(column)
                return shown
            }
            delegate: AbstractButton {
                id: title
                required property string json
                readonly property int column: Number(json)
                readonly property bool numbers: sheet.shown.columns[column]?.[1] === true
                readonly property bool chosen: sheet.sorted === column
                x: (sheet.starts[column] ?? 0) - rows.contentX
                width: (sheet.starts[column + 1] ?? 0) - (sheet.starts[column] ?? 0)
                height: head.height - 1
                text: (sheet.shown.head[column] ?? "").slice(0, 300) || "Column " + (column + 1)
                hoverEnabled: true
                Accessible.role: Accessible.ColumnHeader
                Accessible.name: text
                Accessible.description: !chosen ? "not in order" : sheet.down ? "largest first" : "smallest first"
                Keys.onReturnPressed: clicked()
                Keys.onEnterPressed: clicked()
                onClicked: sheet.press(column)
                onActiveFocusChanged: if (activeFocus) sheet.bring(column)
                AppTip { visible: title.hovered && words.truncated; text: (sheet.shown.head[title.column] ?? "").slice(0, 2000) }
                background: Rectangle {
                    color: title.hovered ? Theme.l1 : "transparent"
                    border.color: title.visualFocus ? Theme.accent : "transparent"
                }
                contentItem: Item {
                    Row {
                        anchors.verticalCenter: parent.verticalCenter
                        x: title.numbers ? parent.width - 12 - width : 12
                        spacing: 4
                        Label {
                            id: words
                            width: Math.min(implicitWidth, title.width - 24 - (title.chosen ? 16 : 0))
                            text: title.text
                            textFormat: Text.PlainText
                            maximumLineCount: 1
                            elide: Text.ElideRight
                            color: title.hovered ? Theme.t1 : Theme.t2
                            font.pixelSize: Theme.px(12)
                            font.weight: Font.Medium
                        }
                        Icon {
                            visible: title.chosen
                            anchors.verticalCenter: parent.verticalCenter
                            shape: sheet.down ? "arrow-down" : "arrow-up"
                            size: 12
                            color: Theme.t2
                        }
                    }
                }
            }
        }
        Rectangle { y: parent.height - 1; width: parent.width; height: 1; color: Theme.l1 }
    }

    ListView {
        id: rows
        visible: sheet.columns > 0
        anchors { left: parent.left; right: parent.right; top: head.bottom; bottom: foot.top }
        SmoothScroll {}
        clip: true
        reuseItems: true
        boundsBehavior: Flickable.StopAtBounds
        flickableDirection: Flickable.HorizontalAndVerticalFlick
        contentWidth: Math.max(width, sheet.starts[sheet.columns])
        model: sheet.columns === 0 ? 0 : sheet.shown.count
        ScrollBar.vertical: AppScrollBar {}
        ScrollBar.horizontal: AppScrollBar {}
        activeFocusOnTab: true
        Accessible.role: Accessible.Table
        Accessible.name: sheet.name + " as a table"
        /** A press gave it the keys: no line round it then. */
        property bool clicked: false
        onActiveFocusChanged: if (!activeFocus) clicked = false
        TapHandler {
            onPressedChanged: {
                if (!pressed) return
                rows.clicked = true
                rows.forceActiveFocus(Qt.MouseFocusReason)
            }
        }
        Keys.onPressed: (event) => {
            const page = height * 0.9
            const by = event.key === Qt.Key_Down ? 40 : event.key === Qt.Key_Up ? -40
                : event.key === Qt.Key_PageDown ? page : event.key === Qt.Key_PageUp ? -page
                : event.key === Qt.Key_Home ? -contentHeight : event.key === Qt.Key_End ? contentHeight : 0
            const across = event.key === Qt.Key_Right ? 40 : event.key === Qt.Key_Left ? -40 : 0
            if (by === 0 && across === 0) return
            contentY = Math.max(0, Math.min(contentHeight - height, contentY + by))
            contentX = Math.max(0, Math.min(contentWidth - width, contentX + across))
            event.accepted = true
        }
        delegate: Item {
            id: row
            required property int index
            readonly property var fields: sheet.columns === 0 ? [] : sheet.fieldsOf(index)
            width: rows.contentWidth
            height: Theme.px(28)
            Accessible.role: Accessible.Row
            Rectangle { anchors.fill: parent; visible: over.hovered; color: Theme.l1 }
            Rectangle { y: parent.height - 1; width: parent.width; height: 1; color: Theme.l1 }
            HoverHandler {
                id: over
                acceptedDevices: Theme.pointers
                /** The cell under the pointer. */
                readonly property Item cell: hovered ? row.childAt(point.position.x, 1) : null
            }
            AppTip {
                parent: over.cell !== null && over.cell.truncated === true ? over.cell : row
                visible: parent !== row
                text: parent === row ? "" : row.fields[parent.column] ?? ""
            }
            Repeater {
                model: sheet.lastColumn - sheet.firstColumn
                delegate: Text {
                    required property int index
                    readonly property int column: sheet.firstColumn + index
                    x: (sheet.starts[column] ?? 0) + 12
                    width: (sheet.starts[column + 1] ?? 0) - (sheet.starts[column] ?? 0) - 24
                    height: row.height
                    text: (row.fields[column] ?? "").slice(0, 300)
                    textFormat: Text.PlainText
                    maximumLineCount: 1
                    elide: Text.ElideRight
                    verticalAlignment: Text.AlignVCenter
                    horizontalAlignment: sheet.shown.columns[column]?.[1] === true ? Text.AlignRight : Text.AlignLeft
                    color: Theme.t1
                    font.family: Theme.sans
                    font.pixelSize: Theme.px(12)
                    font.features: ({ "tnum": 1 })
                    Accessible.role: Accessible.Cell
                    Accessible.name: text
                }
            }
        }
    }
    Rectangle { anchors.fill: rows; visible: rows.activeFocus && !rows.clicked; color: "transparent"; border.color: Theme.accent }

    Item {
        id: foot
        readonly property bool more: sheet.columns > 0 && sheet.shown.total > sheet.shown.count
        anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
        visible: more
        height: more ? howMany.height + 13 : 0
        Rectangle { width: parent.width; height: 1; color: Theme.l2 }
        Label {
            id: howMany
            x: 12
            y: 7
            width: parent.width - 24
            readonly property var said: (number) => Number(number).toLocaleString(Qt.locale(), "f", 0)
            text: !foot.more ? "" : "The first " + said(sheet.shown.count) + (sheet.whole ? " of " + said(sheet.shown.total) : "") + " rows."
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
    }
}
