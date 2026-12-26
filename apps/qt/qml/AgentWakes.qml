import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A

// What wakes an agent, as its page lists it: each with a switch, and a form to add one or change it (the web's
// `standing/Wakes.tsx`).
ColumnLayout {
    id: wakes
    required property var agents
    required property var agent
    /** What wakes it but cannot just now, by the wake's id. */
    required property var problems
    /** The reader's time zone. */
    property string zone: ""
    property string problem: ""
    /** The form that is open: `{kind, id, typed, problem}`, a new one of its kind (`id` "") or that of the one with the id. */
    property var open: null
    // Taken away meanwhile, on another device: its form goes with it.
    readonly property var form: open === null || open.id === "" || agent.wakes.some((wake) => wake.id === open.id) ? open : null
    spacing: 8

    readonly property string agentId: agent.id
    onAgentIdChanged: {
        problem = ""
        open = null
        open = agents.typedIn("wake:" + agentId)
    }
    /** Opens an agent's form, or closes it (null). */
    function put(id, form) {
        agents.keepTyped("wake:" + id, form)
        if (id === agentId) open = form
    }
    function edit(wake) {
        problem = ""
        put(agentId, { kind: wake.kind, id: wake.id, typed: A.wakeTyped(wake), problem: "" })
    }
    // As the page's other forms: it closes at the press, and one refused is back with what was typed and why.
    function save(next, typed) {
        const id = agentId, was = form
        put(id, null)
        problem = ""
        agents.change((as) => A.withFields(as, { wakes: A.withWake(as.wakes, next) }),
            (words) => wakes.put(id, { kind: was.kind, id: was.id, typed: typed, problem: words }))
    }
    function change(how) {
        const id = agentId
        problem = ""
        agents.change((as) => A.withFields(as, { wakes: how(as.wakes) }), (words) => { if (wakes.agentId === id) wakes.problem = words })
    }

    Label {
        Layout.fillWidth: true
        visible: wakes.agent.wakes.length === 0 && wakes.form === null
        text: "Nothing yet: it works when you give it a job."
        color: Theme.t3
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
    }
    SteadyRepeater {
        places: wakes.agent.wakes.length
        delegate: Rectangle {
            id: row
            required property int index
            readonly property bool edited: wakes.form !== null && wakes.form.id !== "" && wakes.form.id === wake.id
            readonly property var wake: wakes.agent.wakes[index] ?? { id: "", kind: "chat", on: false, text: "" }
            readonly property string words: A.wakeWords(wake, wakes.zone)
            Layout.fillWidth: true
            implicitHeight: edited ? editor.implicitHeight : parts.implicitHeight + 14
            radius: Theme.radius(8)
            color: "transparent"
            border.color: Theme.l2
            Loader { id: editor; width: parent.width; active: row.edited; sourceComponent: Editor { wake: row.wake } }
            RowLayout {
                id: parts
                visible: !row.edited
                x: 13
                y: 7
                width: parent.width - 20
                spacing: 8
                Icon { Layout.alignment: Qt.AlignTop; Layout.topMargin: 6; shape: A.wakeKind(row.wake.kind).shape; size: 16; color: Theme.t3 }
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: 4
                    Layout.bottomMargin: 4
                    spacing: 2
                    Label { Layout.fillWidth: true; text: row.words; textFormat: Text.PlainText; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                    Label {
                        Layout.fillWidth: true
                        visible: text !== ""
                        text: row.wake.text
                        textFormat: Text.PlainText
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                        maximumLineCount: 2
                        elide: Text.ElideRight
                    }
                    Label { Layout.fillWidth: true; visible: text !== ""; text: wakes.problems[row.wake.id] ?? ""; textFormat: Text.PlainText; color: Theme.warn; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                }
                AppSwitch {
                    Layout.alignment: Qt.AlignTop
                    Layout.topMargin: 7
                    Accessible.name: row.words
                    on: row.wake.on
                    onToggled: {
                        const id = row.wake.id
                        const next = checked
                        wakes.change((all) => all.map((each) => each.id === id ? A.withFields(each, { on: next }) : each))
                        follow()
                    }
                }
                QuietButton {
                    Layout.alignment: Qt.AlignTop
                    Layout.topMargin: 2
                    shape: "pencil"
                    tip: "Change: " + row.words
                    onClicked: wakes.edit(row.wake)
                }
                QuietButton {
                    Layout.alignment: Qt.AlignTop
                    Layout.topMargin: 2
                    shape: "trash"
                    tip: "Remove: " + row.words
                    onClicked: {
                        const id = row.wake.id
                        wakes.change((all) => all.filter((each) => each.id !== id))
                    }
                }
            }
        }
    }
    Loader {
        Layout.fillWidth: true
        visible: active
        active: wakes.form !== null && wakes.form.id === ""
        sourceComponent: Editor {}
    }
    AppButton {
        id: adds
        visible: wakes.form === null && wakes.agent.wakes.length < A.WAKES_MAX
        variant: "secondary"
        shape: "plus"
        text: "Add"
        onClicked: kinds.under(adds)
        AppMenu {
            id: kinds
            Repeater {
                // By their number: a page read anew leaves the items of an open menu as they are.
                model: A.kindsToAdd(wakes.agent.wakes).length
                delegate: AppMenuItem {
                    required property int index
                    readonly property var adds: A.kindsToAdd(wakes.agent.wakes)[index] ?? A.WAKE_KINDS[index]
                    text: adds.label
                    shape: adds.shape
                    onTriggered: {
                        wakes.problem = ""
                        wakes.put(wakes.agentId, { kind: adds.kind, id: "", typed: A.wakeTyped(null), problem: "" })
                    }
                }
            }
        }
    }
    Problem { Layout.fillWidth: true; text: wakes.problem }

    component Editor: AgentWakeForm {
        agent: wakes.agent
        kind: wakes.form?.kind ?? "chat"
        typed: wakes.form?.typed ?? A.wakeTyped(null)
        problem: wakes.form?.problem ?? ""
        zone: wakes.zone
        onTypedOn: (typed) => wakes.agents.keepTyped("wake:" + wakes.agentId, Object.assign({}, wakes.form, { typed: typed, problem: "" }))
        onCancelled: wakes.put(wakes.agentId, null)
        onSaved: (next, typed) => wakes.save(next, typed)
    }
}
