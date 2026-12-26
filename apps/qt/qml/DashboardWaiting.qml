import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T

// The dashboard's Questions in threads, as the web's (`QuestionsInThreads.tsx`): what the chats ask in Workbench, by what it
// needs of you, the thread asked in last first; a click opens the thread at the question, the mark at its right moves it to
// another group. The groups stand side by side on a wide page.
ColumnLayout {
    id: part
    /** Every chat's Workbench on the page (`Bench`): its types, names and changes. */
    required property var bench
    required property var calls
    /** The page shows: what it holds is read again when a question waits that it does not have. */
    property bool live: true
    /** The page has room for groups side by side: 768 px of it, the web's `@3xl`. */
    property bool wide: false
    signal opened(string thread, string ask)

    /** The waiting questions as the server gave them (`WaitingQuestion`); null until read. */
    property var questions: null
    /** Why they could not be read, and why the last one moved stayed where it was. */
    property string problem: ""
    property string refused: ""
    readonly property var groups: T.waitingGroups(questions ?? [], bench.types, bench.clocks)
    /** The groups shown whole. */
    property var whole: []
    property bool reading: false
    /** What waited as they were last asked for: a question the server does not name is not asked for again and again. */
    property string readFor: ""
    readonly property string waits: bench.session.questionTypes
    readonly property bool wanted: live && bench.types !== null
        && (questions === null || problem !== "" || (readFor !== waits && T.isMissing(questions, bench.types)))
    onWantedChanged: Qt.callLater(read)
    onWaitsChanged: Qt.callLater(read)
    Component.onCompleted: read()
    function read() {
        if (!wanted || reading) return
        reading = true
        readFor = waits
        calls.call("A0.threads", "waiting", {}, (answer) => {
            part.questions = answer.questions
            part.problem = ""
            part.reading = false
            Qt.callLater(part.read)
        }, (words) => {
            part.problem = words
            part.reading = false
        })
    }
    /** Here, not in the question's own row: that one is gone once it moved, and nothing would hear the refusal. */
    function move(asked, type) {
        bench.setType(asked.thread, asked.ask, asked.question.id, type, (words) => part.refused = words)
    }
    spacing: 12

    Label {
        Layout.fillWidth: true
        visible: part.questions === null || part.groups.length === 0
        text: part.questions !== null ? "No thread waits for you." : part.problem !== "" ? part.problem : "Reading…"
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        WaitProbe { name: "dashboard: questions in threads"; screen: "dashboard"; waiting: part.questions === null && part.problem === "" }
    }
    Label {
        Layout.fillWidth: true
        visible: part.refused !== ""
        text: part.refused
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    GridLayout {
        visible: part.groups.length > 0
        Layout.fillWidth: true
        columnSpacing: 16
        rowSpacing: 20
        // As many as have 17 rem each.
        columns: part.wide ? Math.max(1, Math.min(part.groups.length, Math.floor((part.width + 16) / (Theme.px(272) + 16)))) : 1
        KeyedRepeater {
            items: part.groups
            keyOf: (group) => group.type
            delegate: ColumnLayout {
                id: group
                required property string json
                readonly property var modelData: JSON.parse(json)
                readonly property bool all: part.whole.includes(modelData.type)
                readonly property int more: modelData.questions.length - T.GROUP_SHOWN
                Layout.fillWidth: true
                // Each as wide as the others.
                Layout.preferredWidth: 1
                Layout.alignment: Qt.AlignTop
                spacing: 2
                RowLayout {
                    Layout.leftMargin: 8
                    Layout.bottomMargin: 2
                    spacing: 6
                    Label { text: T.typeName(group.modelData.type); color: Theme.t2; font.pixelSize: Theme.small; font.weight: Font.Medium }
                    Label { text: group.modelData.questions.length; color: Theme.t3; font.pixelSize: Theme.small; font.features: ({ "tnum": 1 }) }
                }
                KeyedRepeater {
                    items: group.all ? group.modelData.questions : group.modelData.questions.slice(0, T.GROUP_SHOWN)
                    keyOf: T.placeOf
                    delegate: AbstractButton {
                        id: asked
                        objectName: "waiting-question"
                        required property string json
                        readonly property var modelData: JSON.parse(json)
                        readonly property string chat: modelData.chat === null ? "" : part.bench.names[modelData.chat] || modelData.chatTitle || ""
                        readonly property string title: T.titleOf(part.bench.all, modelData.thread) ?? modelData.title
                        readonly property var clock: T.clockAsked(modelData, part.bench.clocks)
                        Layout.fillWidth: true
                        padding: 8
                        text: modelData.question.question
                        Accessible.name: text + ", " + under.text
                        onClicked: part.opened(modelData.thread, modelData.ask)
                        HoverHandler { cursorShape: Qt.PointingHandCursor }
                        background: Rectangle {
                            radius: Theme.radius(6)
                            color: asked.hovered || asked.down ? Theme.l1 : "transparent"
                            border.width: asked.visualFocus ? 1 : 0
                            border.color: Theme.accent
                        }
                        contentItem: RowLayout {
                            spacing: 8
                            ColumnLayout {
                                Layout.fillWidth: true
                                Layout.alignment: Qt.AlignTop
                                spacing: 2
                                Label {
                                    Layout.fillWidth: true
                                    text: asked.text.replace(/\s+/g, " ")
                                    textFormat: Text.PlainText
                                    color: Theme.t1
                                    font.pixelSize: Theme.px(13)
                                    wrapMode: Text.Wrap
                                    maximumLineCount: 2
                                    elide: Text.ElideRight
                                }
                                Label {
                                    id: under
                                    Layout.fillWidth: true
                                    text: [asked.clock === null ? "" : "goes ahead " + T.aheadAt(asked.clock, part.bench.now), T.sinceText(asked.modelData.askedAt, part.bench.now), asked.chat, asked.title].filter((words) => words !== "").join(" · ")
                                    textFormat: Text.PlainText
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                    elide: Text.ElideRight
                                }
                            }
                            QuestionMark {
                                Layout.alignment: Qt.AlignTop
                                type: group.modelData.type
                                onPicked: (type) => part.move(asked.modelData, type)
                            }
                        }
                    }
                }
                AppButton {
                    visible: group.more > 0
                    size: "sm"
                    variant: "ghost"
                    text: group.all ? "Show fewer" : "Show " + group.more + " more"
                    onClicked: part.whole = group.all ? part.whole.filter((type) => type !== group.modelData.type) : part.whole.concat([group.modelData.type])
                }
            }
        }
    }
}
