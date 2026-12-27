import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A reply's figure (`mdblocks.mjs` `figureBlock`, `chartBlock`), as the web's (`apps/ui/src/visuals`, `visuals.css`):
// - while its fence is still being written, a placeholder holds the room it will take ("Drawing…"), and none of its
//   source shows;
// - a diagram or an SVG is an image the session drew (`diagram`, `svgImage`), as wide as it is up to the column, and
//   fades in when it appears while the reply streams; the chart under a table the same;
// - one that cannot be drawn says so in one line, its source a click away (`</>` shows it on any figure);
// - a card (` ```ui `) runs its program in the session's sandbox (`CardView.qml`);
// - a widget (` ```widget `) runs in Qt's web view (`WidgetView.qml`); in a notebook it is its text.
ColumnLayout {
    id: figure
    /** The block (`mdblocks.mjs`). */
    property var block: ({})
    /** The MarkdownText it belongs to, and the part of it (`MdPart`), which draws diagrams in the text's colours. */
    property var owner: null
    property var part: null
    property bool sourceShown: false
    /** A small page in a notebook: its text, as nothing of a notebook runs. */
    readonly property bool asText: block.kind === "widget" && owner !== null && owner.programs === false
    /** The session was still drawing it as its text was read; what it drew since, null while it draws. */
    readonly property bool drawing: !!block.drawn && block.drawn.drawing === true
    property var late: null
    readonly property var drawn: drawing ? (late !== null && late.url !== undefined ? late : null) : block.drawn !== undefined ? block.drawn : null
    function askLate() {
        if (!drawing) return
        const now = part.drawDiagram(block.source)
        late = now !== null && now.drawing ? null : now ?? {}
    }
    onBlockChanged: askLate()
    Component.onCompleted: askLate()
    Connections {
        target: figure.drawing && figure.owner !== null ? figure.owner.session : null
        function onDiagramDrawn(source) { if (source === figure.block.source) figure.askLate() }
    }
    readonly property string label: block.title ? block.title : block.caption ? block.caption
        : ({ mermaid: "Diagram", svg: "Figure", ui: "Card", widget: "Interactive figure" })[block.figure] || "Chart"
    spacing: 6

    Item {
        Layout.fillWidth: true
        implicitHeight: frame.implicitHeight

        // Held room while the fence streams, or while the session draws.
        Rectangle {
            id: placeholder
            visible: figure.block.kind !== "chart" && figure.block.kind !== "card" && figure.block.kind !== "widget"
                && (figure.block.closed === false || (figure.drawing && figure.late === null))
            width: parent.width
            height: visible ? figure.block.height : 0
            radius: Theme.boxRadius
            color: Theme.card
            border.color: Theme.l2
            Label {
                anchors.centerIn: parent
                text: "Drawing…"
                color: Theme.t3
                font.pixelSize: Theme.small
                SequentialAnimation on opacity {
                    running: placeholder.visible
                    loops: Animation.Infinite
                    NumberAnimation { to: 0.45; duration: 800; easing.type: Easing.InOutQuad }
                    NumberAnimation { to: 1; duration: 800; easing.type: Easing.InOutQuad }
                }
            }
        }

        ColumnLayout {
            id: frame
            visible: !placeholder.visible
            width: parent.width
            spacing: 0

            Image {
                id: image
                visible: figure.drawn !== null
                Layout.preferredWidth: figure.drawn !== null ? Math.min(figure.width, figure.drawn.width) : 0
                Layout.preferredHeight: figure.drawn !== null
                    ? Math.round(Layout.preferredWidth * figure.drawn.height / figure.drawn.width) : 0
                source: figure.drawn !== null ? figure.drawn.url : ""
                sourceSize: Qt.size(Layout.preferredWidth * 2, Layout.preferredHeight * 2)
                fillMode: Image.PreserveAspectFit
                smooth: true
                // Drawn while its reply streams, it fades in; drawn from history, it is there at once.
                opacity: figure.owner !== null && figure.owner.streaming ? 0 : 1
                Component.onCompleted: if (opacity === 0) appear.start()
                NumberAnimation on opacity { id: appear; running: false; to: 1; duration: 450; easing.type: Easing.OutCubic }
                HoverHandler { cursorShape: Qt.PointingHandCursor }
                TapHandler {
                    onTapped: figure.Window.window.showPicture({ url: figure.drawn.url, label: figure.label,
                                                                width: figure.drawn.width, height: figure.drawn.height })
                }
            }

            CardView {
                visible: figure.block.kind === "card"
                active: figure.block.kind === "card" && figure.block.closed !== false
                Layout.fillWidth: true
                source: figure.block.kind === "card" ? figure.block.source : ""
                session: figure.owner !== null ? figure.owner.session : null
                reserved: figure.block.height || 200
            }

            // A widget runs in Qt's web view (`WidgetView.qml`), loaded by its file's name so the web engine starts only
            // when a widget shows: everything else in the app stays native.
            Loader {
                id: widget
                active: figure.block.kind === "widget" && figure.block.closed !== false && !figure.asText
                visible: active
                Layout.fillWidth: true
                Layout.preferredHeight: item !== null ? item.implicitHeight : 0
                Component.onCompleted: setWidget()
                onActiveChanged: setWidget()
                function setWidget() {
                    if (!active) return
                    setSource("WidgetView.qml", {
                        source: Qt.binding(() => figure.block.source || ""),
                        libs: Qt.binding(() => figure.block.libs || []),
                        streaming: Qt.binding(() => figure.owner !== null && figure.owner.streaming === true),
                        reserved: Qt.binding(() => figure.block.height || 200),
                    })
                }
            }

            // One that cannot be drawn: one line, its source a click away.
            RowLayout {
                visible: (figure.block.kind === "figure" || figure.block.kind === "chart") && figure.block.closed !== false
                    && figure.drawn === null
                Layout.fillWidth: true
                spacing: 10
                Label {
                    text: "Couldn't draw this figure."
                    color: Theme.t3
                    font.pixelSize: Theme.small
                }
                AppButton {
                    variant: "ghost"
                    size: "xs"
                    text: figure.sourceShown ? "Hide source" : "Show source"
                    onClicked: figure.sourceShown = !figure.sourceShown
                }
            }
        }

        // `</>`: the source of any figure drawn.
        AbstractButton {
            visible: figure.block.kind !== "chart" && figure.block.closed !== false && !figure.asText
            anchors.top: parent.top
            anchors.right: parent.right
            anchors.margins: 4
            hoverEnabled: true
            opacity: hovered || figure.sourceShown || sourceHover.hovered ? 1 : 0
            containmentMask: opacity > 0 ? null : Theme.nowhere
            Behavior on opacity { NumberAnimation { duration: 150 } }
            implicitWidth: sourceLabel.implicitWidth + 12
            implicitHeight: sourceLabel.implicitHeight + 4
            Accessible.name: "Show the source"
            HoverHandler { id: sourceHover; target: figure; acceptedDevices: Theme.pointers }
            background: Rectangle { radius: 6; color: Theme.raise; border.color: Theme.l2 }
            contentItem: Label {
                id: sourceLabel
                text: "</>"
                horizontalAlignment: Text.AlignHCenter
                color: Theme.t3
                font.family: Theme.mono
                font.pixelSize: Theme.small - 1
            }
            onClicked: figure.sourceShown = !figure.sourceShown
        }
    }

    CodeBlock {
        visible: figure.sourceShown || figure.asText
        Layout.fillWidth: true
        code: visible ? figure.block.source : ""
        language: figure.block.figure === "svg" || figure.block.figure === "widget" ? "xml"
            : figure.block.figure === "ui" ? "tsx" : ""
        session: figure.owner !== null ? figure.owner.session : null
    }

    Label {
        visible: figure.block.caption !== undefined && figure.block.caption !== ""
        Layout.fillWidth: true
        text: figure.block.caption || ""
        wrapMode: Text.Wrap
        color: Theme.t3
        font.pixelSize: Theme.small
    }
}
