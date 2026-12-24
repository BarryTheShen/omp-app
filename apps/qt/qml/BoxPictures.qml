import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import QtQuick.Layouts
import app.omp.desktop
import "attach.mjs" as Attach

// The pictures of a Workbench box (the Workbench's own box and a thread's reply), as the web's (`WorkbenchBox.tsx`):
// each picked, dropped or pasted picture is named in the text where the caret is (`[Image #N, WxH]`, as the chat's
// box names them) and shown as a chip; a picture whose marker was deleted is not sent, and the others are numbered
// 1..K again (`payload`). A thread's message takes at most 8 pictures of 10 MB together (`readPictures`).
Flow {
    id: pics
    /** The app's session (`readPictures`, `clipboardPicture`). */
    required property var session
    /** The box's text field: markers go in at its caret. */
    required property var box
    /** What the box is for, as its text is kept (`Boxes`): its pictures are kept there too, and go with it. They stood in
     *  the next thread's box, and were sent or lost there (Dec 23). */
    property string keptKey: ""
    /** The box's pictures, in their markers' order: `{name, mimeType, data, bytes, width, height, thumb}`. */
    property var pictures: []
    onKeptKeyChanged: {
        problem = ""
        pictures = Boxes.picturesOf(keptKey)
    }
    onPicturesChanged: Boxes.keepPictures(keptKey, pictures)
    Connections {
        target: Boxes
        function onCameBack(from, text, problem) { if (from === pics.keptKey) pics.pictures = Boxes.picturesOf(from) }
    }
    /** Why a picture was not added, until the next one is. */
    property string problem: ""
    readonly property int heldBytes: pictures.reduce((sum, picture) => sum + picture.bytes, 0)

    visible: pictures.length > 0
    spacing: 6
    Accessible.name: "Pictures"

    /** The picker, for the box's Add images button. */
    function pick() { picker.open() }
    /** Pictures by path (picked or dropped). */
    function addPaths(paths) {
        if (paths.length > 0) took(session.readPictures(JSON.stringify(paths), pictures.length, heldBytes))
    }
    /** A paste: a copied picture goes in; true when there was one, so the paste is not taken as text. */
    function paste() {
        const copied = JSON.parse(session.clipboardFiles())
        if (Attach.pastesCopiedFiles(copied.uriList, copied.text)) {
            addPaths(Attach.copiedPaths(copied.uriList, copied.text))
            return true
        }
        if (copied.text !== "") return false
        const answer = session.clipboardPicture(pictures.length, heldBytes)
        if (answer === "") return false
        took(answer)
        return true
    }
    function took(answer) {
        const result = JSON.parse(answer)
        problem = result.problem
        if (result.added.length === 0) return
        const first = pictures.length
        pictures = pictures.concat(result.added)
        const markers = result.added.map((picture, index) => Attach.imageMarker(first + index + 1,
            picture.width === null ? null : { width: picture.width, height: picture.height }))
        const at = box.cursorPosition
        const words = Attach.markersAt(box.text.slice(0, at), markers)
        box.insert(at, words)
        box.cursorPosition = at + words.length
        box.forceActiveFocus()
    }
    /** Takes the `place`th picture out, and its marker out of the text: the later ones move down by one. */
    function remove(place) {
        const gone = place + 1
        box.text = Attach.renumberImageMarkers(box.text, (n) => (n === gone ? null : n > gone ? n - 1 : n))
        pictures = pictures.filter((_, index) => index !== place)
    }
    /** What a message sends: the text with only the named pictures, numbered 1..K, and those pictures' bytes. */
    function payload(text) {
        if (pictures.length === 0) return { text: text, images: [] }
        const compacted = Attach.compactImageMarkers(text, pictures.length)
        return {
            text: compacted.text,
            images: compacted.keep.map((place) => ({ data: pictures[place].data, mimeType: pictures[place].mimeType })),
        }
    }
    function clear() {
        pictures = []
        problem = ""
    }

    Repeater {
        model: pics.pictures
        delegate: Rectangle {
            id: chip
            required property var modelData
            required property int index
            width: chipRow.implicitWidth + 10
            height: 36
            radius: Theme.radius(6)
            color: Theme.raise
            border.color: Theme.l2
            ToolTip.visible: chipHover.hovered
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: modelData.name
            HoverHandler { id: chipHover }
            RowLayout {
                id: chipRow
                x: 4
                anchors.verticalCenter: parent.verticalCenter
                spacing: 6
                Image {
                    Layout.preferredWidth: 28
                    Layout.preferredHeight: 28
                    source: chip.modelData.thumb
                    sourceSize: Qt.size(56, 56)
                    fillMode: Image.PreserveAspectCrop
                    asynchronous: true
                }
                Label { text: "Image " + (chip.index + 1); color: Theme.t2; font.pixelSize: Theme.px(12) }
                RemoveButton {
                    label: "Remove Image " + (chip.index + 1)
                    onClicked: pics.remove(chip.index)
                }
            }
        }
    }

    FileDialog {
        id: picker
        title: "Add images"
        fileMode: FileDialog.OpenFiles
        currentFolder: pics.session.homeFolder()
        nameFilters: ["Pictures (*.png *.jpg *.jpeg *.gif *.webp)"]
        onAccepted: {
            const addresses = []
            for (const address of selectedFiles) addresses.push(String(address))
            pics.addPaths(Attach.copiedPaths(addresses.join("\n"), ""))
        }
    }
}
