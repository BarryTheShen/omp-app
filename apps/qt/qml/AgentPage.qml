import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A
import "details.mjs" as D

// An agent's page, in the chat's place (the web's `standing/AgentPage.tsx`): a box that gives it a job, its jobs, what wakes
// it, what it does, the notes its jobs leave each other, and what it may use. Every part changes where it stands.
Rectangle {
    id: view
    objectName: "agent-page"
    /** The window's agents (`AgentState`). */
    required property var agents
    required property var session
    /** Workbench's thread ids, which become links. */
    property var knownIds: null
    /** Opens a job's thread, in its chat ("" for none). */
    signal threadWanted(string id, string chat)
    signal openThread(string id)
    signal said(string text)
    /** The agent was deleted here. */
    signal deleted(string id)
    /** Every minute anew, for what is told by the clock. */
    property double now: Date.now()

    /** Its deletion was pressed, and the server has not answered. */
    readonly property bool leaving: agents.going.some((one) => one.id === agents.agent)
    readonly property var page: agents.gone && !leaving ? null : agents.page
    readonly property bool there: page !== null
    readonly property var nobody: ({ id: "", name: "", about: "", brief: "", model: null, on: false, wakes: [],
                                     can: { tools: [], reads: [], writes: [], hosts: [] }, jobsADay: 1, dollarsAWeek: null })
    readonly property var agent: there ? page.agent : nobody
    /** The agent as the chat list has it, or null. */
    property var row: null
    // The list hears of a job's thread and chat before the page is read again: the job opens them from then on.
    readonly property var jobs: !there ? [] : A.jobsInOrder(page.jobs.map((job) => {
        const listed = job.chat !== null ? undefined : row?.jobs.find((each) => each.id === job.id)
        return listed === undefined ? job : A.withFields(job, { thread: job.thread ?? listed.thread, chat: listed.chat })
    }))
    readonly property var notes: there ? page.notes : []
    /** The agent's own folder, which its notes' links open in. */
    readonly property string folder: row?.folder ?? ""
    color: Theme.page

    // What was typed on one agent's page is not the next one's: each has its forms as they were left.
    readonly property string shownId: agents.agent
    onShownIdChanged: {
        scroll.contentY = 0
        const named = agents.typedIn("name:" + shownId)
        nameField.text = named?.name ?? ""
        aboutField.text = named?.about ?? ""
        naming = named !== null
        headProblem = ""
        allJobs = false
        jobsProblem = ""
        const brief = agents.typedIn("brief:" + shownId)
        // Closed first: the last one's open form would keep these words as typed here.
        briefing = false
        briefField.text = brief ?? ""
        briefing = brief !== null
        briefProblem = ""
        notSent = ""
    }

    property bool naming: false
    property string headProblem: ""
    property bool allJobs: false
    property string jobsProblem: ""
    property bool briefing: false
    property string briefProblem: ""
    /** Why the last job was not given. */
    property string notSent: ""

    function keepName() { agents.keepTyped("name:" + shownId, { name: nameField.text, about: aboutField.text }) }
    function leaveName() {
        naming = false
        agents.keepTyped("name:" + shownId, null)
    }
    function nameIt(name, about) {
        nameField.text = name
        aboutField.text = about
        naming = true
        keepName()
        nameField.forceActiveFocus()
    }
    function saveName() {
        const name = nameField.text.trim()
        const about = aboutField.text.trim()
        headProblem = ""
        if (name === "") {
            headProblem = "Give it a name."
            return
        }
        leaveName()
        const id = shownId
        agents.change((as) => A.withFields(as, { name: name, about: about }), (words) => {
            if (view.shownId !== id) return agents.keepTyped("name:" + id, { name: name, about: about })
            view.headProblem = words
            view.nameIt(name, about)
        })
    }
    function changeBrief(text) {
        briefField.text = text
        briefing = true
        agents.keepTyped("brief:" + shownId, text)
        briefField.forceActiveFocus()
    }
    function leaveBrief() {
        briefing = false
        agents.keepTyped("brief:" + shownId, null)
    }
    function saveBrief() {
        const typed = briefField.text
        briefProblem = ""
        leaveBrief()
        const id = shownId
        agents.change((as) => A.withFields(as, { brief: typed.trim() }), (words) => {
            if (view.shownId !== id) return agents.keepTyped("brief:" + id, typed)
            view.briefProblem = words
            view.changeBrief(typed)
        })
    }

    Label {
        anchors.centerIn: parent
        width: Math.min(implicitWidth, parent.width - 48)
        visible: !view.there && text !== ""
        text: view.agents.gone ? "This agent is not there any more."
            : view.agents.problem !== "" ? view.agents.problem : late.passed ? "Reading the agent's page…" : ""
        textFormat: Text.PlainText
        horizontalAlignment: Text.AlignHCenter
        color: Theme.t3
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
    }
    Item {
        anchors.fill: parent
        visible: !view.there && !view.agents.gone && view.agents.problem === ""
        WaitProbe { name: "agent: page"; screen: "agent"; waiting: !view.there }
        // A page that comes at once is not first said to be read.
        Timer {
            id: late
            property bool passed: false
            interval: 300
            running: parent.visible
            onRunningChanged: if (running) passed = false
            onTriggered: passed = true
        }
    }

    ColumnLayout {
        anchors.fill: parent
        visible: view.there
        spacing: 0
        RowLayout {
            Layout.fillWidth: true
            Layout.minimumHeight: 44
            Layout.leftMargin: 16
            Layout.rightMargin: 8
            spacing: 8
            ColumnLayout {
                Layout.fillWidth: true
                Layout.topMargin: 6
                Layout.bottomMargin: 6
                spacing: 0
                Label {
                    Layout.fillWidth: true
                    text: view.agent.name
                    textFormat: Text.PlainText
                    color: Theme.t1
                    font.pixelSize: Theme.px(16)
                    font.weight: Font.Medium
                    elide: Text.ElideRight
                    Accessible.role: Accessible.Heading
                }
                Label {
                    Layout.fillWidth: true
                    text: view.leaving ? "Deleting…" : (view.agent.about === "" ? "" : view.agent.about + " · ")
                        + A.rowLine({ on: view.agent.on, jobs: view.jobs, next: view.there ? view.page.next : null }, view.now)
                    textFormat: Text.PlainText
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    elide: Text.ElideRight
                }
            }
            Label { text: view.agent.on ? "On" : "Off"; color: Theme.t2; font.pixelSize: Theme.small }
            AppSwitch {
                Accessible.name: "Something may wake it"
                on: view.agent.on
                onToggled: {
                    const next = checked
                    view.headProblem = ""
                    view.agents.change((as) => A.withFields(as, { on: next }), (words) => view.headProblem = words)
                    follow()
                }
            }
            AppButton {
                id: more
                variant: "ghost"
                size: "sm"
                shape: "ellipsis"
                words: Theme.t2
                Accessible.name: "More"
                onClicked: moreMenu.under(more, true)
                AppMenu {
                    id: moreMenu
                    AppMenuItem { text: "Name and purpose"; shape: "pencil"; onTriggered: view.nameIt(view.agent.name, view.agent.about) }
                    AppMenuItem { text: "Delete…"; shape: "trash"; danger: true; onTriggered: deleting.ask() }
                }
            }
        }
        ColumnLayout {
            visible: view.naming
            Layout.fillWidth: true
            Layout.maximumWidth: 576
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.bottomMargin: 16
            spacing: 12
            Accessible.role: Accessible.Grouping
            Accessible.name: "Name and purpose"
            NamedField {
                label: "Name"
                AppField { id: nameField; Layout.fillWidth: true; maximumLength: A.NAME_MAX; Accessible.name: "Name"; enters: savesName; onTextEdited: view.keepName() }
            }
            NamedField {
                label: "What it is for, in a line (may stay empty)"
                AppField { id: aboutField; Layout.fillWidth: true; maximumLength: A.ABOUT_MAX; Accessible.name: "What it is for, in a line (may stay empty)"; enters: savesName; onTextEdited: view.keepName() }
            }
            Row {
                spacing: 8
                AppButton { id: savesName; text: "Save"; onClicked: view.saveName() }
                AppButton { variant: "ghost"; text: "Cancel"; onClicked: { view.leaveName(); view.headProblem = "" } }
            }
        }
        Problem {
            Layout.fillWidth: true
            Layout.leftMargin: 16
            Layout.rightMargin: 16
            Layout.bottomMargin: 8
            text: view.headProblem
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        Flickable {
            id: scroll
            SmoothScroll {}
            enabled: !view.leaving
            opacity: view.leaving ? 0 : 1
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentWidth: width
            contentHeight: body.height + 32
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: AppScrollBar {}
            /** What it does and what it may use beside each other, by the page's own width (the web's `@4xl`). */
            readonly property bool two: width >= 896
            Item {
                id: body
                x: Math.max(0, (scroll.width - 1400) / 2) + 16
                y: 16
                width: Math.min(scroll.width, 1400) - 32
                height: scroll.two ? Math.max(first.implicitHeight, second.implicitHeight) : first.implicitHeight + 16 + second.implicitHeight
                ColumnLayout {
                    id: first
                    width: scroll.two ? Math.floor((body.width - 16) * 1.15 / 2.15) : body.width
                    spacing: 16
                    ThreadBox {
                        id: give
                        Layout.fillWidth: true
                        session: view.session
                        keptKey: view.there ? "new:agent:" + view.agent.id : ""
                        menuOf: null
                        label: "Give " + view.agent.name + " a job"
                        placeholder: "Give it a job…"
                        hint: view.agents.givenNow.length === 0 ? "Opens a thread" : "On its way…"
                        sendLabel: "Give it the job"
                        notSent: view.notSent
                        onWholeChanged: if (keptKey !== "") Boxes.keep(keptKey, whole)
                        onGoing: (text, images, typed) => {
                            view.notSent = ""
                            clearSent(typed)
                            view.agents.give(text, images)
                        }
                    }
                    Card {
                        Part {
                            title: "Jobs"
                            Label {
                                visible: view.jobs.length === 0 && view.agents.givenNow.length === 0
                                text: "None yet."
                                color: Theme.t3
                                font.pixelSize: Theme.px(13)
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                Layout.leftMargin: -8
                                Layout.rightMargin: -8
                                visible: view.jobs.length > 0 || view.agents.givenNow.length > 0
                                spacing: 0
                                Accessible.role: Accessible.List
                                Accessible.name: "Jobs"
                                Repeater {
                                    model: view.agents.givenNow
                                    delegate: JobLine {
                                        required property var modelData
                                        mark: "waiting"
                                        title: modelData.title
                                        ink: Theme.t2
                                        under: "On its way"
                                    }
                                }
                                SteadyRepeater {
                                    id: listed
                                    /** The jobs its page shows before "All of them". */
                                    readonly property int most: 8
                                    places: view.allJobs ? view.jobs.length : Math.min(most, view.jobs.length)
                                    delegate: JobLine {
                                        id: line
                                        required property int index
                                        readonly property var job: view.jobs[index] ?? { id: "", state: "done", title: "", why: { kind: "person", from: null }, endedAt: null, startedAt: null, problem: null, thread: "", chat: null, spent: 0 }
                                        readonly property bool stopping: view.agents.stoppingNow.includes(job.id)
                                        readonly property bool open: A.isOpen(job) && !stopping
                                        mark: job.state
                                        title: job.title
                                        under: (stopping ? "Stopping" : A.stateWords(job, view.now)) + " · " + A.whyWords(job)
                                        underInk: job.state === "asks" && open ? Theme.warn : job.state === "failed" ? Theme.bad : Theme.t3
                                        spent: job.spent
                                        opens: job.thread !== null
                                        stops: open
                                        onClicked: if (opens) view.threadWanted(job.thread, job.chat ?? "")
                                        onStopWanted: {
                                            view.jobsProblem = ""
                                            view.agents.stop(job.id, (words) => view.jobsProblem = words)
                                        }
                                    }
                                }
                            }
                            AppButton {
                                visible: view.jobs.length > listed.places
                                variant: "ghost"
                                size: "sm"
                                words: Theme.t2
                                text: "All " + view.jobs.length
                                onClicked: view.allJobs = true
                            }
                            Problem { Layout.fillWidth: true; text: view.jobsProblem }
                        }
                    }
                    Card {
                        Part {
                            title: "What it does"
                            hint: "Every job starts with this."
                            Label {
                                Layout.fillWidth: true
                                visible: !view.briefing && view.agent.brief.trim() === ""
                                text: "Not said yet: what does it do, and what must it not do?"
                                color: Theme.warn
                                font.pixelSize: Theme.px(13)
                                wrapMode: Text.Wrap
                            }
                            Words { visible: !view.briefing && markdown.trim() !== ""; markdown: view.agent.brief }
                            AppButton {
                                visible: !view.briefing
                                variant: "secondary"
                                size: "sm"
                                shape: "pencil"
                                text: "Change"
                                onClicked: view.changeBrief(view.agent.brief)
                            }
                            AppArea {
                                id: briefField
                                visible: view.briefing
                                Layout.fillWidth: true
                                Layout.minimumHeight: 6 * Theme.px(20) + 18
                                most: A.BRIEF_MAX
                                onTextChanged: if (view.briefing) view.agents.keepTyped("brief:" + view.shownId, text)
                                Accessible.name: "What it does"
                            }
                            Problem { Layout.fillWidth: true; text: view.briefProblem }
                            Row {
                                visible: view.briefing
                                spacing: 8
                                AppButton { text: "Save"; onClicked: view.saveBrief() }
                                AppButton { variant: "ghost"; text: "Cancel"; onClicked: { view.leaveBrief(); view.briefProblem = "" } }
                            }
                        }
                        Part {
                            title: "Notes"
                            hint: "What its jobs leave for the next one. It writes them itself, a page at most."
                            last: true
                            Label { visible: view.notes.length === 0; text: "Nothing yet."; color: Theme.t3; font.pixelSize: Theme.px(13) }
                            // A line each, and under it when and by which job, whose thread a click opens.
                            SteadyRepeater {
                                places: view.notes.length
                                delegate: ColumnLayout {
                                    id: line
                                    required property int index
                                    readonly property var note: view.notes[index] ?? { text: "", at: 0, thread: "" }
                                    readonly property var job: A.jobOf(note, view.jobs)
                                    Layout.fillWidth: true
                                    spacing: 0
                                    Words { markdown: line.note.text }
                                    AbstractButton {
                                        id: noted
                                        readonly property bool opens: line.note.thread !== null
                                        Layout.maximumWidth: line.width
                                        text: A.noteWords(line.note, line.job, view.now)
                                        focusPolicy: opens ? Qt.StrongFocus : Qt.NoFocus
                                        Accessible.role: opens ? Accessible.Button : Accessible.StaticText
                                        onClicked: if (opens) view.threadWanted(line.note.thread, line.job?.chat ?? "")
                                        HoverHandler { id: overNoted; cursorShape: noted.opens ? Qt.PointingHandCursor : Qt.ArrowCursor }
                                        contentItem: Label {
                                            text: noted.text
                                            textFormat: Text.PlainText
                                            color: noted.opens && (overNoted.hovered || noted.visualFocus) ? Theme.t1 : Theme.t3
                                            font.pixelSize: Theme.small
                                            font.underline: noted.visualFocus
                                            elide: Text.ElideRight
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                ColumnLayout {
                    id: second
                    x: scroll.two ? first.width + 16 : 0
                    y: scroll.two ? 0 : first.implicitHeight + 16
                    width: body.width - x
                    spacing: 16
                    Card {
                        Part {
                            title: "What wakes it"
                            hint: "Each gives it a job of its own."
                            last: true
                            AgentWakes { Layout.fillWidth: true; agents: view.agents; agent: view.agent; problems: view.there ? view.page.problems : ({}); zone: view.session.timeZone() }
                        }
                    }
                    Card {
                        Part {
                            title: "What it may use"
                            hint: "Beside a folder of its own. Nothing else on the computer is there for it."
                            Rectangle {
                                visible: view.there && view.page.open !== null
                                Layout.fillWidth: true
                                implicitHeight: openWords.implicitHeight + 18
                                radius: Theme.radius(8)
                                color: "transparent"
                                border.color: Theme.l2
                                Label {
                                    id: openWords
                                    x: 13
                                    y: 9
                                    width: parent.width - 26
                                    text: "On this computer its jobs reach all that your own chats do. " + (view.there ? view.page.open : "")
                                    textFormat: Text.PlainText
                                    color: Theme.warn
                                    font.pixelSize: Theme.small
                                    wrapMode: Text.Wrap
                                }
                            }
                            AgentMayUse { Layout.fillWidth: true; agents: view.agents; agent: view.agent; session: view.session }
                        }
                        Part {
                            title: "How much"
                            hint: "Last seven days: " + D.fmtCost(view.there ? view.page.week : 0)
                            last: true
                            AgentLimits { Layout.fillWidth: true; agents: view.agents; agent: view.agent }
                        }
                    }
                }
            }
        }
    }

    KeptBox {
        key: give.keptKey
        onOpened: (text) => give.show(text)
        onTaken: (before, next) => { if (give.whole === before) give.show(next) }
    }
    Connections {
        target: Boxes
        function onCameBack(from, text, problem) {
            if (from !== give.keptKey) return
            give.show(text)
            view.notSent = problem
        }
    }

    AppAlert {
        id: deleting
        property string agentId: ""
        property var asks: ({ title: "", text: "" })
        title: asks.title
        words: asks.text
        action: "Delete"
        danger: true
        /** The words stay the asked one's while it goes. */
        function ask() {
            agentId = view.agent.id
            asks = A.deleteWords(view.agent.name)
            open()
        }
        onAccepted: {
            const id = agentId
            view.headProblem = ""
            view.agents.remove(id, () => view.deleted(id), (words) => {
                if (view.shownId === id) view.headProblem = words
                else view.said(words)
            })
        }
    }

    /** A card of its parts, a line between them. */
    component Card: Rectangle {
        default property alias parts: column.data
        Layout.fillWidth: true
        implicitHeight: column.implicitHeight + 2
        radius: Theme.radius(8)
        color: Theme.panel
        border.color: Theme.l2
        ColumnLayout {
            id: column
            x: 1
            y: 1
            width: parent.width - 2
            spacing: 0
        }
    }
    component Part: ColumnLayout {
        id: part
        property string title: ""
        property string hint: ""
        property bool last: false
        default property alias holds: inside.data
        Layout.fillWidth: true
        spacing: 0
        Accessible.role: Accessible.Grouping
        Accessible.name: title
        ColumnLayout {
            id: inside
            Layout.fillWidth: true
            Layout.margins: 16
            spacing: 12
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 2
                Label { text: part.title; color: Theme.t1; font.pixelSize: Theme.px(14); font.weight: Font.Medium }
                Label { visible: part.hint !== ""; Layout.fillWidth: true; text: part.hint; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
            }
        }
        Rectangle { visible: !part.last; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
    }
    component Words: MarkdownText {
        Layout.fillWidth: true
        session: view.session
        folder: view.folder
        knownIds: view.knownIds
        fontSize: Theme.px(14)
        onOpenThread: (id) => view.openThread(id)
        onAnchorAt: (item, y) => scroll.contentY = Math.max(0, Math.min(scroll.contentHeight - scroll.height, item.mapToItem(scroll.contentItem, 0, y).y - 8))
        onSaid: (text) => view.said(text)
    }
    /** A job: its mark, its title over how it stands and what gave it, what it cost, and what stops it. */
    component JobLine: AbstractButton {
        id: job
        property string mark: ""
        property string title: ""
        property color ink: Theme.t1
        property string under: ""
        property color underInk: Theme.t3
        property real spent: 0
        property bool opens: false
        property bool stops: false
        signal stopWanted()
        Layout.fillWidth: true
        implicitHeight: 44
        focusPolicy: opens ? Qt.StrongFocus : Qt.NoFocus
        Accessible.role: opens ? Accessible.Button : Accessible.StaticText
        Accessible.name: title + ", " + under
        HoverHandler { id: over; cursorShape: job.opens ? Qt.PointingHandCursor : Qt.ArrowCursor }
        background: Rectangle {
            radius: Theme.radius(6)
            color: over.hovered && (job.opens || job.stops) ? Theme.l1 : "transparent"
            border.width: job.visualFocus ? 2 : 0
            border.color: Theme.accent
        }
        contentItem: RowLayout {
            spacing: 10
            AgentMark { Layout.leftMargin: 8; kind: job.mark }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 0
                Label { Layout.fillWidth: true; text: job.title; textFormat: Text.PlainText; color: job.ink; font.pixelSize: Theme.px(13); elide: Text.ElideRight }
                Label { Layout.fillWidth: true; text: job.under; textFormat: Text.PlainText; color: job.underInk; font.pixelSize: Theme.small; elide: Text.ElideRight }
            }
            Label {
                visible: job.spent > 0
                Layout.rightMargin: job.stops ? 0 : 8
                text: D.fmtCost(job.spent)
                color: Theme.t3
                font.pixelSize: Theme.small
            }
            QuietButton {
                visible: job.stops
                Layout.rightMargin: 4
                shape: "circle-stop"
                tip: "Stop " + job.title
                onClicked: job.stopWanted()
            }
        }
    }
}
