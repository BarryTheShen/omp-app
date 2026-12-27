import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A Jupyter notebook (the web's `NotebookView.tsx`): its cells as the session read them (`viewedParts`), with what their last
// run gave under them. Nothing in it runs: an output's HTML is drawn in the window's web view with programs off
// (`WidgetView.qml` `still`), made only while its cell is near the view.
Item {
    id: notebook
    required property var session
    required property string name
    /** `{cells, pictures}`: each cell as JSON, `{kind, run?, source?, parts}`; a picture is `[address, width, height]`. */
    required property var parts
    property string folder: ""
    /** Where its links start, inside the folder. */
    property string from: ""
    property bool readOnly: false
    property var knownIds: null
    signal openThread(string id)
    signal said(string text)
    readonly property bool unread: parts !== null && parts.unread === true

    onPartsChanged: Qt.callLater(show)
    Component.onCompleted: show()
    /** Another version of the file is shown where the reader was. */
    property var shown: null
    function show() {
        if (shown === parts) return
        shown = parts
        const at = cells.placed ? cells.place() : null
        const began = cells.count > 0
        cells.clear()
        cells.model = 0
        cells.model = parts?.cells?.length ?? 0
        if (cells.count === 0) return
        if (began && at === null) cells.show(-1)
        else cells.show(Math.min(at?.index ?? 0, cells.count - 1), at?.under)
    }

    Label {
        visible: notebook.unread || (notebook.parts?.cells?.length === 0)
        x: 12
        y: 12
        width: parent.width - 24
        text: notebook.unread ? "This is not a notebook the app can read. Source shows what is in the file." : "This notebook is empty."
        color: notebook.unread ? Theme.t2 : Theme.t3
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
        Accessible.role: notebook.unread ? Accessible.AlertMessage : Accessible.StaticText
    }

    SteadyList {
        id: cells
        anchors.fill: parent
        sides: 24
        lead: 8
        header: Item { implicitHeight: 8 }
        footer: Item { implicitHeight: 8 }
        activeFocusOnTab: count > 0
        Accessible.role: Accessible.Document
        Accessible.name: notebook.name + " as a notebook"
        // A press gives it the keys, unless what was pressed in it has them.
        TapHandler {
            onTapped: {
                let at = cells.Window.activeFocusItem
                while (at !== null && at !== cells) at = at.parent
                if (at === null) cells.forceActiveFocus(Qt.MouseFocusReason)
            }
        }
        Keys.onPressed: (event) => {
            const page = height * 0.9
            const by = event.key === Qt.Key_Down ? 40 : event.key === Qt.Key_Up ? -40
                : event.key === Qt.Key_PageDown ? page : event.key === Qt.Key_PageUp ? -page
                : event.key === Qt.Key_Home ? -contentHeight : event.key === Qt.Key_End ? contentHeight : 0
            if (by === 0) return
            go(contentY + by)
            event.accepted = true
        }
        delegate: SteadyRow {
            id: row
            list: cells
            /** Within a view's height of what shows. */
            readonly property bool near: y + height > cells.contentY - cells.height && y < cells.contentY + 2 * cells.height
            sourceComponent: ColumnLayout {
                id: cell
                readonly property var facts: JSON.parse(notebook.parts.cells[row.index])
                spacing: 8
                Label {
                    visible: cell.facts.kind === "code" && cell.facts.source !== ""
                    Layout.bottomMargin: -6
                    text: "[" + (cell.facts.run ?? " ") + "]"
                    color: Theme.t3
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(11)
                }
                Loader {
                    Layout.fillWidth: true
                    active: cell.facts.kind === "code" && cell.facts.source !== ""
                    visible: active
                    sourceComponent: markdownPart
                    onLoaded: item.markdown = cell.facts.source
                }
                Repeater {
                    model: cell.facts.parts.length
                    delegate: Loader {
                        id: part
                        required property int index
                        readonly property var facts: cell.facts.parts[index]
                        Layout.fillWidth: true
                        // A picture before its cell's own size is known, and a page before it is drawn, have none.
                        sourceComponent: facts.kind === "markdown" ? markdownPart : facts.kind === "picture" ? picturePart
                            : facts.kind === "html" ? pagePart : facts.kind === "text" || facts.kind === "error" ? textPart : wordsPart
                        onLoaded: {
                            if (facts.kind === "markdown") item.markdown = facts.text
                            else item.facts = facts
                            if (facts.kind === "html") item.near = Qt.binding(() => row.near)
                        }
                    }
                }
            }
        }
    }
    Rectangle { anchors.fill: cells; visible: cells.activeFocus; color: "transparent"; border.color: Theme.accent }

    Component {
        id: markdownPart
        MarkdownText {
            id: words
            knownIds: notebook.knownIds
            folder: notebook.folder
            from: notebook.from
            readOnly: notebook.readOnly
            programs: false
            session: notebook.session
            fontSize: Theme.px(14)
            onOpenThread: (id) => notebook.openThread(id)
            onAnchorAt: (item, y) => cells.go(item.mapToItem(cells.contentItem, 0, y).y - 8)
            onSaid: (text) => notebook.said(text)
        }
    }
    Component {
        id: picturePart
        // Charts are drawn for white paper, and often leave it to the page.
        Item {
            id: picture
            property var facts: null
            readonly property var file: facts === null ? ["", 0, 0] : notebook.parts.pictures[facts.at] ?? ["", 0, 0]
            readonly property real wide: file[1] > 0 ? file[1] : drawn.implicitWidth
            readonly property real high: file[2] > 0 ? file[2] : drawn.implicitHeight
            implicitHeight: wide > 0 ? Math.round(paper.width * high / wide) : 0
            Rectangle {
                id: paper
                width: Math.min(picture.width, picture.wide)
                height: parent.height
                radius: Theme.radius(6)
                color: "white"
                Accessible.role: Accessible.Graphic
                Accessible.name: picture.facts?.alt ?? "Output"
                Image {
                    id: drawn
                    anchors.fill: parent
                    source: picture.file[0]
                    asynchronous: true
                    fillMode: Image.PreserveAspectFit
                    smooth: true
                }
            }
        }
    }
    Component {
        id: textPart
        Rectangle {
            id: output
            property var facts: null
            readonly property bool failed: facts !== null && facts.kind === "error"
            implicitHeight: Math.min(Theme.px(384), printed.contentHeight + 16)
            radius: Theme.radius(6)
            color: failed ? Theme.alpha(Theme.badBase, 0.1) : "transparent"
            border.color: view.activeFocus ? Theme.accent : "transparent"
            Flickable {
                id: view
                anchors.fill: parent
                anchors.margins: 1
                clip: true
                contentWidth: printed.contentWidth + 24
                contentHeight: printed.contentHeight + 14
                boundsBehavior: Flickable.StopAtBounds
                activeFocusOnTab: contentHeight > height || contentWidth > width
                Accessible.role: Accessible.StaticText
                Accessible.name: "Output"
                ScrollBar.vertical: AppScrollBar {}
                ScrollBar.horizontal: AppScrollBar {}
                SmoothScroll {}
                TextEdit {
                    id: printed
                    x: 12
                    y: 7
                    readOnly: true
                    selectByMouse: true
                    textFormat: TextEdit.PlainText
                    wrapMode: TextEdit.NoWrap
                    text: output.facts === null ? "" : output.facts.text
                        + (output.facts.more > 0 ? "\n\u2026 " + Number(output.facts.more).toLocaleString(Qt.locale(), "f", 0) + " more letters" : "")
                    color: output.failed ? Theme.bad : Theme.t2
                    selectionColor: Theme.accentFill
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(12)
                }
            }
        }
    }
    Component {
        id: pagePart
        // The room of a page that is not there keeps the height it had.
        Item {
            id: place
            objectName: page.status === Loader.Ready ? "output-page" : ""
            property var facts: null
            property bool near: false
            property real high: 120
            implicitHeight: high
            Accessible.role: Accessible.WebDocument
            Accessible.name: "Output"
            // Each is a web page of its own: none is made while the reader scrolls past.
            readonly property bool wanted: near && !Motion.scrolling
            onNearChanged: if (!near) page.source = ""
            onWantedChanged: make()
            onFactsChanged: make()
            function make() {
                if (wanted && facts !== null && page.status === Loader.Null)
                    page.setSource("WidgetView.qml", { source: facts.text, still: true, reserved: high })
            }
            Loader {
                id: page
                width: parent.width
                height: parent.height
            }
            Connections {
                target: page.item
                function onImplicitHeightChanged() { place.high = page.item.implicitHeight }
            }
        }
    }
    Component {
        id: wordsPart
        Label {
            property var facts: null
            text: facts !== null && facts.kind === "long" ? "This output is too long to be shown here."
                : "This output is made by a program, and nothing of a notebook runs here."
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
    }
}
