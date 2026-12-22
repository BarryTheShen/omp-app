import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "speed.mjs" as S

// The dashboard's Speed, as the web's (`SpeedSection.tsx`): how many slow moments the person could notice in a minute of
// use, by day or by version, whose they were, and what they were, down to what the app did around one. Read when it
// comes into view; what it showed last shows at once.
ColumnLayout {
    id: speed
    required property var session
    /** It came into view: the server goes through two weeks of recordings for it. */
    property bool seen: false
    property var summary: null
    property string problem: ""
    /** The device whose moments show; "" for the one used most. */
    property string device: ""
    property string by: "day"
    property string picked: ""
    /** The kind of moment that is open, its newest ones, and which of those are open. */
    property string kind: ""
    property var recent: null
    property string recentProblem: ""
    property var opened: ({})
    readonly property string shown: summary === null || summary.device === null ? "" : summary.device
    readonly property var bars: shown === "" ? [] : S.speedBars(summary, by, Date.now())
    readonly property var chosen: S.chosenBar(bars, picked)
    readonly property var headline: shown === "" ? null : S.speedHeadline(summary, Date.now())
    readonly property PortCalls calls: PortCalls {}
    spacing: 12

    onSeenChanged: if (seen) read()

    function read() {
        const asked = device
        const args = { days: S.SPEED_DAYS }
        const zone = session.timeZone()
        if (asked !== "") args.device = asked
        if (zone !== "") args.timeZone = zone
        problem = ""
        calls.open("A0.moments", "summary", args, (answer) => {
            if (asked === speed.device) speed.summary = answer
        }, (words) => {
            if (asked === speed.device) speed.problem = S.problemWords(words, "read how your apps run")
        })
    }
    function pickDevice(id) {
        device = id
        picked = ""
        kind = ""
        summary = null
        read()
    }
    function openKind(name) {
        kind = kind === name ? "" : name
        recent = null
        recentProblem = ""
        opened = ({})
        if (kind === "") return
        calls.open("A0.moments", "recent", { device: shown, name: name, limit: S.RECENT_SHOWN }, (answer) => {
            if (name === speed.kind) speed.recent = answer.moments
        }, (words) => {
            if (name === speed.kind) speed.recentProblem = S.problemWords(words, "read what happened")
        })
    }
    /** Whose a slow moment was, as a colour: one not known is no one's, so it is grey. */
    function blameColor(id, index) { return id === "unexplained" ? Theme.t4 : Theme.series(index) }

    // A choice of a few, side by side.
    component Choice: Rectangle {
        id: choice
        property string label: ""
        property string value: ""
        property var options: []
        signal pick(string id)
        implicitWidth: choices.implicitWidth + 4
        implicitHeight: 30
        radius: Theme.radius(8)
        color: "transparent"
        border.color: Theme.l2
        Accessible.role: Accessible.Grouping
        Accessible.name: label
        RowLayout {
            id: choices
            anchors.fill: parent
            anchors.margins: 2
            spacing: 2
            Repeater {
                model: choice.options
                delegate: AppButton {
                    required property var modelData
                    size: "xs"
                    variant: choice.value === modelData.id ? "secondary" : "ghost"
                    text: modelData.label
                    onClicked: choice.pick(modelData.id)
                }
            }
        }
    }

    // Whose some moments were, side by side: as wide as each one's part.
    component Blames: Item {
        id: blames
        property var counts: ({})
        readonly property real total: S.BLAMES.reduce((sum, blame) => sum + (counts[blame.id] || 0), 0)
        Row {
            anchors.fill: parent
            Repeater {
                model: S.BLAMES
                delegate: Rectangle {
                    required property var modelData
                    required property int index
                    width: blames.total === 0 ? 0 : blames.width * (blames.counts[modelData.id] || 0) / blames.total
                    height: blames.height
                    color: speed.blameColor(modelData.id, index)
                }
            }
        }
    }

    Label {
        Layout.fillWidth: true
        visible: speed.problem !== ""
        text: speed.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
        Accessible.name: text
    }
    Label {
        visible: speed.summary === null && speed.problem === ""
        text: "Reading…"
        color: Theme.t3
        font.pixelSize: Theme.body
        WaitProbe { name: "dashboard: speed"; screen: "dashboard"; waiting: speed.seen && speed.summary === null && speed.problem === "" }
    }
    Label {
        Layout.fillWidth: true
        visible: speed.summary !== null && speed.shown === ""
        text: "Nothing yet: your apps count from their next use."
        color: Theme.t3
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Flow {
        Layout.fillWidth: true
        visible: speed.shown !== ""
        spacing: 8
        Choice {
            visible: speed.summary !== null && speed.summary.devices.length > 1
            label: "Which app"
            value: speed.shown
            options: speed.summary === null ? [] : speed.summary.devices.map((each) => ({ id: each.device, label: S.deviceWords(each.device) }))
            onPick: (id) => speed.pickDevice(id)
        }
        Choice {
            label: "A bar for each"
            value: speed.by
            options: [{ id: "day", label: "By day" }, { id: "version", label: "By version" }]
            onPick: (id) => { speed.by = id; speed.picked = "" }
        }
    }
    RowLayout {
        Layout.fillWidth: true
        visible: speed.headline !== null
        spacing: 6
        Label {
            Layout.alignment: Qt.AlignBaseline
            text: speed.headline === null ? "" : speed.headline.rate
            color: Theme.t1
            font.pixelSize: Theme.px(20)
            font.weight: Font.Medium
        }
        Label {
            Layout.fillWidth: true
            Layout.alignment: Qt.AlignBaseline
            text: speed.headline === null ? "" : speed.headline.words
            color: Theme.t2
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
        }
    }
    // A bar a day or a version, as high as its slow moments in a minute of use, coloured by whose they were.
    Row {
        id: graph
        readonly property real highest: speed.bars.reduce((most, bar) => Math.max(most, bar.rate || 0), 0.1)
        readonly property real barWidth: (width - spacing * Math.max(0, speed.bars.length - 1)) / Math.max(1, speed.bars.length)
        Layout.fillWidth: true
        Layout.preferredHeight: 144
        visible: speed.headline !== null
        spacing: 4
        Repeater {
            model: speed.bars
            delegate: AbstractButton {
                id: bar
                required property var modelData
                required property int index
                readonly property bool on: speed.chosen !== null && speed.chosen.key === modelData.key
                // Where not every day fits under its bar, the chosen one, the first and the last say theirs.
                readonly property bool named: graph.barWidth >= Theme.px(38) || on || index === 0 || index === speed.bars.length - 1
                width: graph.barWidth
                height: graph.height
                Accessible.name: modelData.words
                Accessible.checked: on
                onClicked: if (modelData.used) speed.picked = modelData.key
                background: Rectangle {
                    color: "transparent"
                    radius: Theme.radius(4)
                    border.width: bar.visualFocus ? 2 : 0
                    border.color: Theme.accent
                }
                contentItem: Item {
                    Label {
                        anchors.horizontalCenter: parent.horizontalCenter
                        anchors.bottom: stack.top
                        anchors.bottomMargin: 4
                        text: bar.modelData.rateWords
                        color: bar.modelData.against === "worse" ? Theme.bad : Theme.t3
                        font.pixelSize: Theme.px(10)
                        font.weight: bar.modelData.against === "worse" ? Font.Medium : Font.Normal
                    }
                    Column {
                        id: stack
                        readonly property real total: S.BLAMES.reduce((sum, blame) => sum + bar.modelData.blames[blame.id], 0)
                        readonly property real tall: Math.max(bar.modelData.used ? 2 : 0, (bar.modelData.rate || 0) / graph.highest * 0.7 * parent.height)
                        width: Math.min(36, parent.width)
                        height: tall
                        anchors.horizontalCenter: parent.horizontalCenter
                        anchors.bottom: ground.top
                        anchors.bottomMargin: 2
                        opacity: bar.on || bar.hovered ? 1 : 0.75
                        // The first of them stands at the bottom.
                        Repeater {
                            model: S.BLAMES.length
                            delegate: Rectangle {
                                required property int index
                                readonly property int from: S.BLAMES.length - 1 - index
                                readonly property string whose: S.BLAMES[from].id
                                width: stack.width
                                height: stack.total === 0 ? 0 : stack.tall * bar.modelData.blames[whose] / stack.total
                                color: speed.blameColor(whose, from)
                            }
                        }
                    }
                    Rectangle {
                        id: ground
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.bottom: day.top
                        anchors.bottomMargin: 2
                        height: 1
                        color: Theme.l2
                    }
                    Label {
                        id: day
                        anchors.bottom: parent.bottom
                        x: bar.index === 0 ? Math.max(0, (parent.width - width) / 2)
                            : bar.index === speed.bars.length - 1 ? Math.min(parent.width - width, (parent.width - width) / 2) : (parent.width - width) / 2
                        height: Theme.px(14)
                        text: bar.named ? bar.modelData.label : ""
                        color: bar.on ? Theme.t1 : Theme.t3
                        font.pixelSize: Theme.px(10)
                    }
                }
                HoverHandler { cursorShape: bar.modelData.used ? Qt.PointingHandCursor : Qt.ArrowCursor }
                ToolTip {
                    visible: bar.hovered && !bar.on
                    delay: 400
                    text: bar.modelData.words
                }
            }
        }
    }
    Label {
        Layout.fillWidth: true
        visible: speed.chosen !== null
        text: speed.chosen === null ? "" : speed.chosen.words
        color: Theme.t2
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Flow {
        Layout.fillWidth: true
        visible: speed.headline !== null
        spacing: 12
        Accessible.role: Accessible.List
        Accessible.name: "Whose they were"
        Repeater {
            model: S.BLAMES
            delegate: Row {
                id: whose
                required property var modelData
                required property int index
                spacing: 6
                Rectangle {
                    anchors.verticalCenter: parent.verticalCenter
                    width: 8
                    height: 8
                    radius: Theme.radius(2)
                    color: speed.blameColor(whose.modelData.id, whose.index)
                }
                Label {
                    text: whose.modelData.label
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    HoverHandler { id: over }
                    ToolTip { visible: over.hovered; delay: 400; text: whose.modelData.words }
                }
            }
        }
    }
    // What the slow moments were, the most frequent first; one opens to its newest, with what happened around each.
    ColumnLayout {
        Layout.fillWidth: true
        visible: speed.headline !== null
        spacing: 0
        Accessible.role: Accessible.List
        Accessible.name: "What it was"
        Repeater {
            model: speed.shown === "" ? [] : speed.summary.kinds
            delegate: ColumnLayout {
                id: one
                required property var modelData
                readonly property bool open: speed.kind === modelData.name
                Layout.fillWidth: true
                spacing: 0
                Rectangle { Layout.fillWidth: true; Layout.preferredHeight: 1; color: Theme.l2 }
                AbstractButton {
                    id: kindRow
                    Layout.fillWidth: true
                    implicitHeight: 32
                    Accessible.name: S.kindWords(one.modelData.name)
                    onClicked: speed.openKind(one.modelData.name)
                    background: Rectangle {
                        radius: Theme.radius(6)
                        color: kindRow.hovered ? Theme.alpha(Theme.l1, 0.5) : "transparent"
                        border.width: kindRow.visualFocus ? 2 : 0
                        border.color: Theme.accent
                    }
                    contentItem: RowLayout {
                        spacing: 8
                        Icon { shape: "chevron-right"; size: 14; rotation: one.open ? 90 : 0; color: Theme.t3 }
                        Label {
                            Layout.fillWidth: true
                            text: S.kindWords(one.modelData.name)
                            color: Theme.t1
                            font.pixelSize: Theme.body
                            elide: Text.ElideRight
                        }
                        Label {
                            text: one.modelData.count + "×" + (one.modelData.worst > 0 ? ", worst " + S.amountWords(one.modelData.worst, one.modelData.unit) : "")
                            color: Theme.t3
                            font.pixelSize: Theme.body
                        }
                        Blames { Layout.preferredWidth: 48; Layout.preferredHeight: 6; counts: one.modelData.blames }
                    }
                }
                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 22
                    Layout.bottomMargin: 8
                    visible: one.open && speed.recent === null
                    text: speed.recentProblem !== "" ? speed.recentProblem : "Reading…"
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                    WaitProbe { name: "dashboard: a slow moment"; screen: "dashboard"; waiting: one.open && speed.recent === null && speed.recentProblem === "" }
                }
                // One slow moment: when, how long and why; opened, what the app did around it.
                Repeater {
                    model: one.open && speed.recent !== null ? speed.recent : []
                    delegate: ColumnLayout {
                        id: told
                        required property var modelData
                        required property int index
                        readonly property string key: modelData.at + "-" + index
                        readonly property bool open: speed.opened[key] === true
                        Layout.fillWidth: true
                        Layout.leftMargin: 22
                        spacing: 2
                        AbstractButton {
                            id: toldRow
                            Layout.fillWidth: true
                            implicitHeight: 24
                            Accessible.name: S.timeWords(told.modelData.at) + ", " + S.amountWords(told.modelData.amount, told.modelData.unit) + ", " + S.kindWords(told.modelData.why)
                            onClicked: {
                                const next = Object.assign({}, speed.opened)
                                next[told.key] = !told.open
                                speed.opened = next
                            }
                            background: Rectangle {
                                radius: Theme.radius(6)
                                color: toldRow.hovered ? Theme.alpha(Theme.l1, 0.5) : "transparent"
                                border.width: toldRow.visualFocus ? 2 : 0
                                border.color: Theme.accent
                            }
                            contentItem: RowLayout {
                                spacing: 6
                                Icon { shape: "chevron-right"; size: 12; rotation: told.open ? 90 : 0; color: Theme.t3 }
                                Label { Layout.preferredWidth: Theme.px(112); text: S.timeWords(told.modelData.at); color: Theme.t3; font.pixelSize: Theme.small }
                                Label { Layout.preferredWidth: Theme.px(48); text: S.amountWords(told.modelData.amount, told.modelData.unit); color: Theme.t1; font.pixelSize: Theme.small }
                                Label { Layout.fillWidth: true; text: S.kindWords(told.modelData.why); color: Theme.t2; font.pixelSize: Theme.small; elide: Text.ElideRight }
                            }
                        }
                        ColumnLayout {
                            Layout.fillWidth: true
                            Layout.leftMargin: 18
                            Layout.bottomMargin: 8
                            visible: told.open
                            spacing: 2
                            Accessible.role: Accessible.List
                            Accessible.name: "What happened"
                            Repeater {
                                model: told.open ? told.modelData.steps : []
                                delegate: RowLayout {
                                    id: step
                                    required property var modelData
                                    Layout.fillWidth: true
                                    spacing: 8
                                    Label {
                                        Layout.preferredWidth: Theme.px(56)
                                        Layout.alignment: Qt.AlignTop
                                        horizontalAlignment: Text.AlignRight
                                        text: S.stepTime(step.modelData.at)
                                        color: Theme.t3
                                        font.pixelSize: Theme.small
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        text: S.stepWords(step.modelData)
                                        color: Theme.t2
                                        font.pixelSize: Theme.small
                                        wrapMode: Text.Wrap
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
