import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// Spike N0: the chat list, the message box and a frame counter, in the app's dark theme (Tern dark: #14171c, #d7dce4).
ApplicationWindow {
    id: root
    width: 1100
    height: 760
    visible: true
    title: "omp app (Qt spike)"
    color: "#14171c"
    // Markdown links take the palette's link colour: Qt's default blue is unreadable on the dark background.
    palette.link: "#7fb2ff"
    palette.linkVisited: "#b29cff"

    readonly property color ink: "#d7dce4"
    readonly property color muted: "#8b93a1"
    readonly property color card: "#1b1f26"
    readonly property color line: "#2a303a"
    readonly property color accent: "#e0a458"

    Transcript { id: transcript }

    // Frames drawn per second, over the last half second: shown in the corner and printed, to compare a resize here
    // with the web-engine builds'.
    property int frames: 0
    property real fps: 0
    FrameAnimation {
        running: true
        onTriggered: root.frames += 1
    }
    Timer {
        interval: 500
        repeat: true
        running: true
        onTriggered: {
            root.fps = root.frames * 2
            root.frames = 0
            console.log("fps=" + root.fps + " size=" + root.width + "x" + root.height
                        + " dpr=" + Screen.devicePixelRatio)
        }
    }

    // The app's own shortcuts reach the app: shown when pressed, not acted on in the spike.
    property string lastShortcut: "none yet"
    Shortcut { sequences: ["Ctrl+W"]; onActivated: root.lastShortcut = "Ctrl+W" }
    Shortcut { sequences: ["Ctrl+K"]; onActivated: root.lastShortcut = "Ctrl+K" }
    Shortcut { sequences: ["Ctrl+N"]; onActivated: root.lastShortcut = "Ctrl+N" }
    Shortcut { sequences: ["Ctrl+Shift+P"]; onActivated: root.lastShortcut = "Ctrl+Shift+P" }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0

        Rectangle {
            Layout.fillWidth: true
            Layout.preferredHeight: 40
            color: root.card
            RowLayout {
                anchors.fill: parent
                anchors.leftMargin: 16
                anchors.rightMargin: 16
                Label {
                    text: "Qt spike · 5,000 rows · " + Math.round(root.width) + "×" + Math.round(root.height)
                          + " · scale " + Screen.devicePixelRatio.toFixed(2)
                    color: root.muted
                    font.pixelSize: 13
                    Layout.fillWidth: true
                }
                Label {
                    text: "shortcut: " + root.lastShortcut
                    color: root.muted
                    font.pixelSize: 13
                }
                Label {
                    objectName: "fps"
                    text: root.fps + " fps"
                    color: root.accent
                    font.pixelSize: 13
                    font.bold: true
                }
            }
        }

        ListView {
            id: list
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            model: transcript.count
            reuseItems: true
            cacheBuffer: 800
            spacing: 6
            topMargin: 12
            bottomMargin: 12
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
            Component.onCompleted: positionViewAtEnd()

            delegate: Item {
                id: row
                required property int index
                readonly property bool mine: transcript.isMine(index)
                width: ListView.view.width
                height: bubble.height

                Rectangle {
                    id: bubble
                    x: row.mine ? row.width - width - 24 : 24
                    width: row.mine ? Math.min(body.implicitWidth + 28, row.width * 0.7)
                                    : Math.min(row.width - 48, 820)
                    height: body.height + 20
                    radius: 14
                    color: row.mine ? "#262b34" : "transparent"

                    TextEdit {
                        id: body
                        x: 14
                        y: 10
                        width: parent.width - 28
                        readOnly: true
                        selectByMouse: true
                        persistentSelection: true
                        wrapMode: TextEdit.Wrap
                        textFormat: TextEdit.MarkdownText
                        text: transcript.markdownAt(row.index)
                        color: root.ink
                        selectionColor: "#3d4a5c"
                        font.pixelSize: 15
                        onLinkActivated: (link) => Qt.openUrlExternally(link)
                    }
                }
            }
        }

        // The message box: where the input method (fcitx5, pinyin) is checked.
        Rectangle {
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(box.implicitHeight + 32, 220)
            color: root.color
            Rectangle {
                anchors.fill: parent
                anchors.margins: 12
                radius: 18
                color: root.card
                border.color: root.line
                ScrollView {
                    anchors.fill: parent
                    anchors.margins: 6
                    TextArea {
                        id: box
                        objectName: "box"
                        placeholderText: "Write a message… (try pinyin: nihao → 你好)"
                        placeholderTextColor: root.muted
                        color: root.ink
                        wrapMode: TextArea.Wrap
                        font.pixelSize: 15
                        background: null
                        focus: true
                    }
                }
            }
        }
    }
}
