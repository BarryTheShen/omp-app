import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "links.mjs" as Links
import "segments.mjs" as Seg
import "threads.mjs" as T

// Markdown as the web's transcript draws it (#8): the prose as Markdown, each fenced code block on its own
// (`CodeBlock.qml`), and every link doing what the web's does (`links.mjs`): a Workbench thread opens (`openThread`), a
// `#section` brings its heading into view (`anchorAt`, for the view around to scroll), a file of the chat's folder opens
// in the app's viewer (`session.openFile`), a SiYuan block, a page or mail goes to the system; anything else does
// nothing. A link that cannot open says why (`said`).
ColumnLayout {
    id: md
    property string markdown: ""
    /** Workbench's thread ids, which become links (`threads.mjs` `knownIds`); null for none. */
    property var knownIds: null
    /** The chat's folder, which file links open in; "" when the text belongs to none. */
    property string folder: ""
    /** Where relative links start, inside the folder (a Markdown file's own folder). */
    property string from: ""
    property var session: null
    property color color: Theme.t1
    property string fontFamily: Qt.application.font.family
    property int fontSize: Theme.body
    property bool italic: false
    property int weight: Font.Normal
    signal openThread(string id)
    signal anchorAt(Item item, real y)
    signal said(string text)
    spacing: 8

    readonly property var parts: Seg.segments(markdown)

    function follow(href) {
        const link = Links.linkKind(href)
        if (link.kind === "thread") md.openThread(link.value)
        else if (link.kind === "anchor") md.reveal(link.value)
        else if (link.kind === "system") Qt.openUrlExternally(link.value)
        else if (link.kind === "file") {
            if (md.folder === "") {
                md.said(href.trim() + " names a file, but this text belongs to no chat's folder.")
                return
            }
            const file = Links.resolveFileLink(link.value, md.folder, md.from)
            if (file.kind === "outside") md.said(file.path + " is outside this chat's folder: links open only its own files.")
            else if (md.session !== null) md.session.openFile(md.folder, file.path)
        }
    }

    // The heading a `#fragment` names, GitHub's way across the whole text: found by its words in its prose part, in
    // order, so a repeated heading's `-1` is the second of them.
    function reveal(fragment) {
        const places = []
        for (let index = 0; index < partItems.count; index++) {
            const part = partItems.itemAt(index)
            if (part === null || part.prose !== true) continue
            const plain = part.edit.getText(0, part.edit.length)
            let at = 0
            const words = Links.headingTexts(part.source)
            for (let each = 0; each < words.length; each++) {
                const found = plain.indexOf(words[each], at)
                places.push({ slug: Links.headingSlug(words[each]), edit: part.edit, at: found })
                if (found !== -1) at = found + words[each].length
            }
        }
        const index = Links.headingIndex(places.map((place) => place.slug), fragment)
        if (index === -1 || places[index].at === -1) return
        const place = places[index]
        md.anchorAt(place.edit, place.edit.positionToRectangle(place.at).y)
    }

    Repeater {
        id: partItems
        model: md.parts.length
        delegate: Loader {
            id: part
            required property int index
            readonly property var segment: md.parts[index]
            readonly property bool prose: segment.kind === "prose"
            readonly property string source: prose ? segment.text : ""
            readonly property Item edit: item
            Layout.fillWidth: true
            sourceComponent: prose ? proseText : codeBlock
        }
    }

    Component {
        id: proseText
        TextEdit {
            readOnly: true
            selectByMouse: true
            wrapMode: Text.Wrap
            textFormat: TextEdit.MarkdownText
            text: T.linkThreadIds(parent ? parent.segment.text : "", md.knownIds)
            color: md.color
            font.family: md.fontFamily
            font.pixelSize: md.fontSize
            font.italic: md.italic
            font.weight: md.weight
            selectionColor: Theme.accentFill
            onLinkActivated: (link) => md.follow(link)
            // A link shows the hand, as a page's does.
            HoverHandler { cursorShape: parent.hoveredLink !== "" ? Qt.PointingHandCursor : Qt.IBeamCursor }
        }
    }

    Component {
        id: codeBlock
        CodeBlock {
            code: parent ? parent.segment.code : ""
            language: parent ? parent.segment.language : ""
            session: md.session
        }
    }
}
