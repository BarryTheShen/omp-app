import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// A picture over the window, as large as it allows, as the web's figure viewer: one sent in a message, one a step brought,
// a thread's, a reply's figure. A click on a large one shows it at its own size, where it scrolls, and back; Esc, the ✕ or
// a click beside it closes it.
Popup {
    id: viewer
    objectName: "picture-viewer"
    required property var session
    /** What shows: its address, what it is called, and for a figure its size and its address as `size` pixels wide. */
    property var shown: ({ url: "", label: "" })
    property bool ownSize: false
    function show(picture) {
        shown = picture
        ownSize = false
        open()
    }
    /** A figure is drawn from lines: it is as large as the window. A picture is as large as it is, a small one twice that. */
    readonly property bool drawn: shown.width > 0
    readonly property size own: drawn ? Qt.size(shown.width, shown.height) : Qt.size(picture.implicitWidth, picture.implicitHeight)
    readonly property real roomX: (parent ? parent.width : 800) - 96
    readonly property real roomY: (parent ? parent.height : 600) - 144
    readonly property real fits: own.width > 0 ? Math.min(roomX / own.width, roomY / own.height,
        drawn ? 4 : Math.max(1, Math.min(2, 480 / Math.max(own.width, own.height)))) : 1
    readonly property bool larger: !drawn && fits < 1
    readonly property real shownAt: ownSize ? 1 : fits
    parent: Overlay.overlay
    anchors.centerIn: parent
    modal: true
    focus: true
    padding: 12
    Overlay.modal: Scrim {}
    background: PopSurface {}
    onClosed: shown = { url: "", label: "" }
    contentItem: ColumnLayout {
        spacing: 8
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            DialogTitle { Layout.fillWidth: true; text: viewer.shown.label; wrapMode: Text.NoWrap; elide: Text.ElideRight }
            PanelButton {
                visible: !viewer.drawn
                text: "Open with the system"
                onClicked: Qt.openUrlExternally(viewer.session.savedPicture(viewer.shown.url))
            }
            ToolButton {
                id: close
                implicitWidth: 28
                implicitHeight: 28
                Accessible.name: "Close"
                onClicked: viewer.close()
                contentItem: Item {
                    Icon { anchors.centerIn: parent; shape: "x"; size: 16; color: close.hovered ? Theme.t1 : Theme.t3 }
                }
                background: Rectangle { radius: Theme.radius(6); color: close.hovered ? Theme.l1 : "transparent" }
            }
        }
        Flickable {
            id: stage
            Layout.preferredWidth: Math.max(240, Math.min(viewer.roomX, viewer.own.width * viewer.shownAt))
            Layout.preferredHeight: Math.max(80, Math.min(viewer.roomY, viewer.own.height * viewer.shownAt))
            Layout.alignment: Qt.AlignHCenter
            contentWidth: Math.max(width, viewer.own.width * viewer.shownAt)
            contentHeight: Math.max(height, viewer.own.height * viewer.shownAt)
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            interactive: viewer.ownSize
            ScrollBar.vertical: AppScrollBar { policy: stage.contentHeight > stage.height ? ScrollBar.AlwaysOn : ScrollBar.AlwaysOff }
            Image {
                id: picture
                anchors.centerIn: parent
                width: viewer.own.width * viewer.shownAt
                height: viewer.own.height * viewer.shownAt
                source: viewer.shown.url
                sourceSize: viewer.drawn ? Qt.size(viewer.own.width * viewer.fits * 2, viewer.own.height * viewer.fits * 2) : undefined
                smooth: true
                mipmap: true
                Accessible.role: Accessible.Graphic
                Accessible.name: viewer.shown.label
                HoverHandler { cursorShape: viewer.larger ? Qt.PointingHandCursor : Qt.ArrowCursor }
                TapHandler { enabled: viewer.larger; onTapped: viewer.ownSize = !viewer.ownSize }
            }
        }
    }
}
