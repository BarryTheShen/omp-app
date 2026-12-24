import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "tools.mjs" as Tools

// A run of tool calls as one card (the web's `ToolGroup`): its state, how many calls, and its title (else the call
// running now, else its calls by tool, then how many failed); open, its calls' own cards with the thinking and the
// lead-ins between them, in order. The chat view (`holder`) keeps it open or folded by its key (a group scrolled away
// and back keeps it), and its Alt+O opens or folds every group as every card.
Rectangle {
    id: group
    property var row
    property var holder
    readonly property var head: Tools.groupHead(row)
    readonly property string openKey: "group:" + row.key
    readonly property bool open: holder !== null && holder !== undefined && holder.callOpen(openKey)
    implicitHeight: column.implicitHeight + 2
    radius: Theme.toolRadius
    color: Theme.toolFill
    // A failed call tints the border: the error ink 40 % into the border's line (`.tv-card--error`), as alpha.
    border.color: Theme.toolBorder(head.failed > 0 ? Theme.faded(Theme.bad, 0.46) : Theme.l2)
    clip: true
    // Console's hairlines above and under; Blocks' bar at the left, in the run's state (as ToolView's card).
    Rectangle { z: 1; visible: Theme.style.tool === "rule"; width: parent.width; height: 1; color: Theme.l2 }
    Rectangle {
        z: 1; visible: Theme.style.tool === "rule"; y: parent.height - 1; width: parent.width; height: 1
        color: Theme.l2
    }
    Rectangle {
        z: 1; visible: Theme.style.tool === "block"; width: 3; height: parent.height
        color: group.head.failed > 0 ? Theme.badBase : Theme.c["ok"]
    }

    ColumnLayout {
        id: column
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.margins: 1
        spacing: 0

        ToolView.Head {
            Layout.fillWidth: true
            status: group.head.status
            name: group.head.name
            runs: group.head.words
            open: group.open
            onTapped: group.holder.toggleCall(group.openKey)
        }
        Rectangle {
            Layout.fillWidth: true
            visible: group.open
            implicitHeight: 1
            color: Theme.l2
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: 8
            visible: group.open
            spacing: 6
            // By index: a Repeater's `modelData` would turn each call's nested arrays into Qt lists.
            SteadyRepeater {
                places: group.open ? group.row.items.length : 0
                delegate: Loader {
                    required property int index
                    Layout.fillWidth: true
                    readonly property var entry: group.row.items[index] ?? ({ kind: "gone" })
                    sourceComponent: entry.kind === "call" ? callCard : entry.kind === "lead" ? leadIn
                        : entry.kind === "gone" ? null : thinking
                }
            }
        }
    }

    Component {
        id: callCard
        ToolView {
            call: parent ? parent.entry.call : ({})
            holder: group.holder
        }
    }

    // The model's words before a call (`tv-group-lead`): Markdown, in the muted ink, its links as a reply's.
    Component {
        id: leadIn
        MarkdownText {
            markdown: parent ? parent.entry.text : ""
            knownIds: group.holder ? group.holder.knownIds : null
            folder: group.holder ? group.holder.chatFolder : ""
            session: group.holder ? group.holder.session : null
            color: Theme.t2
            fontSize: Theme.px(13)
            onOpenThread: (id) => group.holder.openThread(id)
            onAnchorAt: (item, y) => group.holder.reveal(item, y)
            onSaid: (text) => group.holder.say(text)
        }
    }

    // The model's thinking between calls, folded to a line (the web's `ThinkingBlock`); a provider's redacted thinking
    // opens to say so.
    Component {
        id: thinking
        ColumnLayout {
            id: thought
            readonly property var entry: parent ? parent.entry : ({})
            property bool open: false
            readonly property WholeEntry rest: WholeEntry {
                cut: thought.entry.cut ?? ""
                open: thought.open
                session: group.holder ? group.holder.session : null
            }
            spacing: 4
            RowLayout {
                spacing: 6
                Icon { shape: "chevron-right"; size: 11; rotation: thought.open ? 90 : 0; color: Theme.t3 }
                Label {
                    text: "thinking" + (thought.entry.redacted ? " · redacted" : "")
                    color: Theme.t3
                    font.pixelSize: Theme.px(13)
                }
                TapHandler { onTapped: thought.open = !thought.open }
            }
            Label {
                Layout.fillWidth: true
                visible: thought.open
                WaitProbe { name: "chat: thinking"; screen: "chat"; waiting: thought.rest.reading }
                text: thought.entry.redacted ? "(redacted by provider)"
                    : thought.rest.reading ? "Reading…" : (thought.entry.text ?? "")
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
        }
    }
}
