import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "segments.mjs" as Seg

// The file a link opened (#8), beside the chat as the web's viewer opens it: its name and place, then a Markdown file as
// Markdown (its own links starting in its folder), text in the theme's code colours, a picture, or for any other file
// the words that it cannot be shown here. Open with the system's app saves it on this computer and opens it there;
// Close puts the viewer away. Read-only: editing a file is the Files panel's (#10).
Rectangle {
    id: viewer
    required property var session
    /** Workbench's thread ids, which become links in a Markdown file. */
    property var knownIds: null
    signal openThread(string id)
    signal said(string text)
    color: "transparent"

    readonly property var file: {
        try {
            return session.viewedFile === "" ? null : JSON.parse(session.viewedFile)
        } catch (error) {
            return null
        }
    }
    readonly property var colours: ({
        "keyword": Theme.c["syn-keyword"], "string": Theme.c["syn-string"], "number": Theme.c["syn-number"],
        "comment": Theme.c["syn-comment"], "function": Theme.c["syn-function"], "type": Theme.c["syn-type"],
        "property": Theme.c["syn-property"], "variable": Theme.c["syn-variable"], "operator": Theme.c["syn-operator"]
    })

    function sizeWords(bytes) {
        if (bytes < 1024) return bytes + " B"
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB"
        return (bytes / (1024 * 1024)).toFixed(1) + " MiB"
    }

    ColumnLayout {
        anchors.fill: parent
        anchors.margins: 12
        spacing: 8

        RowLayout {
            Layout.fillWidth: true
            spacing: 6
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                Label {
                    Layout.fillWidth: true
                    text: viewer.file ? viewer.file.name : ""
                    color: Theme.t1
                    font.pixelSize: Theme.px(14)
                    font.weight: 600
                    elide: Text.ElideMiddle
                }
                Label {
                    Layout.fillWidth: true
                    text: viewer.file ? viewer.file.path : ""
                    color: Theme.t3
                    font.pixelSize: Theme.px(11)
                    elide: Text.ElideMiddle
                }
            }
            PanelButton {
                text: "Open with the system's app"
                visible: viewer.file !== null && viewer.file.state === "shown"
                onClicked: viewer.session.openFileWithSystem()
            }
            PanelButton {
                text: "Close"
                Accessible.name: "Close the file"
                onClicked: viewer.session.closeFile()
            }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        Label {
            Layout.fillWidth: true
            visible: viewer.file !== null && (viewer.file.saveProblem ?? "") !== ""
            text: viewer.file ? viewer.file.saveProblem ?? "" : ""
            color: Theme.bad
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            visible: viewer.file !== null && viewer.file.cut === true
            text: viewer.file ? "Showing the first 2 MiB of " + viewer.sizeWords(viewer.file.size)
                + ": the system's app opens all of it." : ""
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }

        // What the file is: reading, failed, shown in its viewer.
        Label {
            Layout.fillWidth: true
            visible: viewer.file !== null && viewer.file.state !== "shown"
            text: viewer.file === null ? ""
                : viewer.file.state === "reading" ? "Reading…"
                : "Could not open " + viewer.file.path + ": " + viewer.file.error + "."
            color: viewer.file !== null && viewer.file.state === "failed" ? Theme.bad : Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        Label {
            Layout.fillWidth: true
            visible: viewer.file !== null && viewer.file.state === "shown" && viewer.file.viewer === "other"
            text: viewer.file ? "This file (" + viewer.sizeWords(viewer.file.size) + ") can't be shown here: open it with the system's app." : ""
            color: Theme.t2
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }
        Flickable {
            id: page
            Layout.fillWidth: true
            Layout.fillHeight: true
            visible: viewer.file !== null && viewer.file.state === "shown" && viewer.file.viewer !== "other"
            clip: true
            contentWidth: width
            contentHeight: shown.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded; width: 8 }
            Loader {
                id: shown
                width: page.width - 10
                sourceComponent: viewer.file === null || viewer.file.state !== "shown" ? null
                    : viewer.file.viewer === "markdown" ? markdownFile
                    : viewer.file.viewer === "text" ? textFile
                    : viewer.file.viewer === "image" ? pictureFile : null
            }
        }
    }

    Component {
        id: markdownFile
        MarkdownText {
            markdown: viewer.file.text
            knownIds: viewer.knownIds
            folder: viewer.file.folder
            from: viewer.file.from ?? ""
            session: viewer.session
            fontSize: Theme.px(14)
            onOpenThread: (id) => viewer.openThread(id)
            onAnchorAt: (item, y) => {
                page.contentY = Math.max(0, Math.min(item.mapToItem(page.contentItem, 0, y).y - 8,
                    page.contentHeight - page.height))
            }
            onSaid: (text) => viewer.said(text)
        }
    }
    Component {
        id: textFile
        TextEdit {
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.WrapAnywhere
            textFormat: TextEdit.RichText
            text: Seg.codeHtml(viewer.file.runs ?? null, viewer.file.text, viewer.colours)
            color: Theme.t1
            font.family: Theme.mono
            font.pixelSize: Theme.px(12)
            selectionColor: Theme.accentFill
        }
    }
    Component {
        id: pictureFile
        Image {
            source: viewer.file.image ?? ""
            fillMode: Image.PreserveAspectFit
            // As large as the panel allows, never larger than the picture.
            height: sourceSize.width > 0 ? Math.min(sourceSize.height, width * sourceSize.height / sourceSize.width) : 0
            asynchronous: true
            cache: false
        }
    }
}
