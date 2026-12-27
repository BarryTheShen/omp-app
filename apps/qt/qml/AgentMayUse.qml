import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A
import "toall.mjs" as T

// What an agent's chats may use beside their own folder: tools, folders, sites; what is not here is not there for them (the
// web's `MayUse` in `standing/MayUse.tsx`).
ColumnLayout {
    id: may
    required property var agents
    required property var agent
    required property var session
    readonly property var can: agent.can
    readonly property var folders: A.foldersOf(can)
    readonly property string repo: can.repo ?? ""
    readonly property var others: A.otherTools(can.tools)
    property string problem: ""
    property string siteProblem: ""
    spacing: 16

    readonly property string agentId: agent.id
    onAgentIdChanged: {
        problem = ""
        siteProblem = ""
        site.clear()
    }
    function change(how) { changeAgent((as) => A.withFields(as, { can: how(as.can) })) }
    function changeAgent(how) {
        const id = agentId
        problem = ""
        agents.change(how, (words) => { if (may.agentId === id) may.problem = words })
    }
    function addSite() {
        const name = A.siteOf(site.text)
        siteProblem = name === null ? A.SITE_REFUSED : ""
        if (name === null) return
        site.clear()
        if (!can.hosts.includes(name)) change((now) => A.withSite(now, name))
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: 0
        Accessible.role: Accessible.Grouping
        Accessible.name: "Tools"
        Head { text: "Tools" }
        Repeater {
            model: A.TOOL_GROUPS
            delegate: Allowed {
                id: tool
                required property var modelData
                label: modelData.label
                hint: modelData.hint
                on: modelData.tools.every((each) => may.can.tools.includes(each))
                onPicked: (on) => may.change((now) => A.withTools(now, tool.modelData, on))
            }
        }
        Allowed {
            visible: may.session.serverCan.includes("host.broadcasts")
            label: T.TO_ALL.may
            hint: T.TO_ALL.mayHint
            on: may.agent.sends === true
            onPicked: (on) => may.changeAgent((as) => A.withFields(as, { sends: on }))
        }
        SteadyRepeater {
            places: may.others.length
            delegate: Thing {
                required property int index
                label: may.others[index] ?? ""
                onTakenAway: {
                    const gone = label
                    may.change((now) => A.withFields(now, { tools: now.tools.filter((each) => each !== gone) }))
                }
            }
        }
    }
    // A server from before them has none (`can.repo` missing).
    ColumnLayout {
        visible: may.can.repo !== undefined
        Layout.fillWidth: true
        spacing: 4
        Accessible.role: Accessible.Grouping
        Accessible.name: "Repository"
        Head { text: A.REPO.title }
        None { visible: may.can.repo === null }
        Thing {
            visible: may.repo !== ""
            label: may.repo
            mono: true
            onTakenAway: may.change((now) => A.withFields(now, { repo: null }))
        }
        Label {
            Layout.fillWidth: true
            visible: may.repo !== ""
            text: A.REPO.about
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        AppButton { variant: "secondary"; size: "sm"; text: may.repo === "" ? A.REPO.add : A.REPO.other; onClicked: choosingRepo.open() }
    }
    ColumnLayout {
        Layout.fillWidth: true
        spacing: 4
        Accessible.role: Accessible.Grouping
        Accessible.name: "Folders"
        Head { text: "Folders beside its own" }
        None { visible: may.folders.length === 0 }
        SteadyRepeater {
            places: may.folders.length
            delegate: Thing {
                id: folder
                required property int index
                readonly property var one: may.folders[index] ?? { folder: "", changes: false }
                label: one.folder
                mono: true
                onTakenAway: {
                    const gone = label
                    may.change((now) => A.withFolder(now, gone, null))
                }
                AppSelect {
                    implicitWidth: 120
                    Accessible.name: "What it may do in " + folder.label
                    model: ["May read", "May change"]
                    currentIndex: folder.one.changes ? 1 : 0
                    onActivated: (index) => {
                        const path = folder.label
                        may.change((now) => A.withFolder(now, path, index === 1 ? "writes" : "reads"))
                        currentIndex = Qt.binding(() => folder.one.changes ? 1 : 0)
                    }
                }
            }
        }
        Label {
            Layout.fillWidth: true
            visible: may.folders.some((each) => each.changes)
            text: "Whatever runs in a folder it may change later runs what it left there."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        AppButton { variant: "secondary"; size: "sm"; text: "Add a folder"; onClicked: choosing.open() }
    }
    ColumnLayout {
        Layout.fillWidth: true
        spacing: 4
        Accessible.role: Accessible.Grouping
        Accessible.name: "Sites"
        Head { text: "Sites its programs and pages may reach" }
        None { visible: may.can.hosts.length === 0 }
        SteadyRepeater {
            places: may.can.hosts.length
            delegate: Thing {
                required property int index
                readonly property string host: may.can.hosts[index] ?? ""
                label: host === "*" ? "Every site" : host
                mono: host !== "*"
                onTakenAway: {
                    const gone = host
                    may.change((now) => A.withoutSite(now, gone))
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.maximumWidth: 384
            spacing: 8
            AppField {
                id: site
                Layout.fillWidth: true
                Accessible.name: "A site to add"
                placeholderText: "example.com, or * for every site"
                inputMethodHints: Qt.ImhNoPredictiveText | Qt.ImhNoAutoUppercase
                enters: adds
            }
            AppButton { id: adds; variant: "secondary"; text: "Add"; enabled: site.text.trim() !== ""; onClicked: may.addSite() }
        }
        Problem { Layout.fillWidth: true; text: may.siteProblem }
    }
    Problem { Layout.fillWidth: true; text: may.problem }

    OpenFolder {
        id: choosing
        start: may.session.folder
        title: "A folder it may use"
        description: may.agent.name + " may read what is in it. Say afterwards whether it may change it too."
        action: "Allow"
        onChosen: (folder) => {
            if (!may.can.reads.includes(folder) && !may.can.writes.includes(folder)) may.change((now) => A.withFolder(now, folder, "reads"))
        }
    }

    // The server says whether it can be one; until then, and when not, the chooser stays.
    OpenFolder {
        id: choosingRepo
        start: may.session.folder
        title: A.REPO.title
        description: A.REPO.about
        action: "Choose"
        take: (folder, done, failed) => may.agents.change((as) => A.withFields(as, { can: A.withFields(as.can, { repo: folder }) }), failed, done)
    }

    component Head: Label { Layout.bottomMargin: 4; color: Theme.t2; font.pixelSize: Theme.small }
    component None: Label { text: "None."; color: Theme.t3; font.pixelSize: Theme.small }
    /** A thing it may do or not, with a word on what that lets it. */
    component Allowed: AbstractButton {
        id: allowed
        property string label: ""
        property string hint: ""
        property bool on: false
        signal picked(bool on)
        Layout.fillWidth: true
        implicitHeight: Math.max(36, words.implicitHeight + 8)
        Accessible.role: Accessible.CheckBox
        Accessible.name: label
        Accessible.checkable: true
        Accessible.checked: on
        onClicked: picked(!on)
        contentItem: RowLayout {
            spacing: 10
            CheckMark { ticked: allowed.on; keyed: allowed.visualFocus }
            ColumnLayout {
                id: words
                Layout.fillWidth: true
                spacing: 0
                Label { Layout.fillWidth: true; text: allowed.label; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                Label { Layout.fillWidth: true; text: allowed.hint; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
            }
        }
    }
    /** One thing it may use, with what takes it away again. */
    component Thing: RowLayout {
        id: thing
        property string label: ""
        property bool mono: false
        default property alias more: extra.data
        signal takenAway()
        Layout.fillWidth: true
        Layout.minimumHeight: 32
        spacing: 4
        Label {
            Layout.fillWidth: true
            text: thing.label
            textFormat: Text.PlainText
            color: Theme.t1
            font.family: thing.mono ? Theme.mono : Theme.sans
            font.pixelSize: thing.mono ? Theme.small : Theme.px(13)
            // A path says the most at its end: it takes a second line.
            wrapMode: thing.mono ? Text.WrapAnywhere : Text.NoWrap
            elide: thing.mono ? Text.ElideNone : Text.ElideRight
            HoverHandler { id: over }
            ToolTip.visible: over.hovered && truncated
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: thing.label
        }
        RowLayout { id: extra; visible: children.length > 0 }
        QuietButton { shape: "x"; tip: "Take away " + thing.label; onClicked: thing.takenAway() }
    }
}
