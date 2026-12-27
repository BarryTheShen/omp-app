import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "segments.mjs" as Seg

// A code block of a reply (#8), as the web's (`tr-code`): the code on the inset background in the theme's code colours
// where its language is known (`session.highlightCode`), with Copy in its top right corner while the pointer is over
// the block or the button has the keyboard; Copy says "Copied" for a moment.
Rectangle {
    id: block
    property string code: ""
    property string language: ""
    property var session: null
    /** The face of the text it stands in (`MdPart`), by itself the app's: a line of code stands as high as one of its words. */
    property var face: ({ size: Theme.px(14), mono: Theme.mono, code: Theme.px(12) })
    implicitHeight: codeText.implicitHeight + 26
    radius: Theme.radius(8)
    color: Theme.codeBg
    border.color: Theme.l2

    readonly property var colours: ({
        "keyword": Theme.c["syn-keyword"], "string": Theme.c["syn-string"], "number": Theme.c["syn-number"],
        "comment": Theme.c["syn-comment"], "function": Theme.c["syn-function"], "type": Theme.c["syn-type"],
        "property": Theme.c["syn-property"], "variable": Theme.c["syn-variable"], "operator": Theme.c["syn-operator"]
    })
    readonly property string runs: session === null ? "" : session.highlightCode(code, language)

    HoverHandler { id: hover; acceptedDevices: Theme.pointers }

    // Its lines are never broken: longer ones scroll sideways.
    Flickable {
        id: view
        anchors.fill: parent
        anchors.margins: 1
        contentWidth: codeText.implicitWidth + 28
        contentHeight: height
        flickableDirection: Flickable.HorizontalFlick
        boundsBehavior: Flickable.StopAtBounds
        interactive: contentWidth > width
        clip: interactive
        ScrollBar.horizontal: AppScrollBar {}
        SideScroll {}
        TextEdit {
            id: codeText
            x: 14
            y: 12
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.NoWrap
            textFormat: TextEdit.RichText
            // Given to it only when it is another, as a text's words are (`MdBlocks`' `written`).
            readonly property string written: Seg.codeHtml(block.runs, block.code, block.colours).replace("white-space:pre-wrap", "white-space:pre;line-height:" + block.face.size * 1.55 + "px")
            text: written
            color: Theme.t1
            font: Qt.font({ family: block.face.mono, pixelSize: Math.round(block.face.code) })
            selectionColor: Theme.accentFill
        }
    }

    // The clipboard, through a text field of its own (Qt Quick has no clipboard type).
    TextEdit { id: clipboard; visible: false }
    Timer { id: copiedFor; interval: 1500 }

    Button {
        id: copy
        anchors.top: parent.top
        anchors.right: parent.right
        anchors.margins: 6
        opacity: hover.hovered || copy.activeFocus || copiedFor.running ? 1 : 0
        containmentMask: opacity > 0 ? null : Theme.nowhere
        text: copiedFor.running ? "Copied" : "Copy"
        Accessible.name: "Copy code"
        implicitHeight: 22
        leftPadding: 8
        rightPadding: 8
        contentItem: Label {
            text: copy.text
            color: copy.hovered ? Theme.t1 : Theme.t2
            font.pixelSize: Theme.px(11)
            font.weight: 500
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        background: Rectangle { radius: Theme.radius(5); color: Theme.raise; border.color: Theme.l2 }
        onClicked: {
            clipboard.text = block.code
            clipboard.selectAll()
            clipboard.copy()
            clipboard.text = ""
            copiedFor.restart()
        }
    }
}
