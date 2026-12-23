import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import "look.mjs" as Look
import "setup.mjs" as Setup
import "proposal.mjs" as Proposal

Popup {
    id: setup
    property int page: 0
    property var picks: ({})
    property var planRows: []
    property var setupSteps: []
    property bool planCaptured: false
    property var pending: []
    property var applied: []
    property int writeIndex: 0
    property string writeMode: ""
    property string pendingKey: ""
    property string problem: ""
    /** omp's settings, for the ones a chat proposes. */
    property var defs: []
    /** A chat's proposal (`proposal.mjs`): the setup opens on its plan of changes instead of the questions. */
    property string proposal: ""
    /** What the proposal named that the setup does not change, each with why. */
    property var left: []
    signal interview(string text)
    signal providers()
    property var configData: {
        try { return session.config === "" ? null : JSON.parse(session.config) }
        catch (error) { return null }
    }
    readonly property var lookData: Look.readLook(session.look)
    readonly property var lookMode: Look.modeOf(lookData)
    readonly property var lookStyle: Look.styleOf(lookData, Theme.styles)
    readonly property var current: currentValues()
    readonly property var changes: Setup.planFor(answers(), current)
    readonly property var question: page < Setup.QUESTIONS.length ? Setup.QUESTIONS[page] : null
    readonly property var selected: question ? (picks[question.id] || []) : []
    /** The page after the questions (what would change), and the last one. */
    readonly property bool planning: page === Setup.QUESTIONS.length
    readonly property bool made: page === Setup.QUESTIONS.length + 1
    closePolicy: pendingKey === "" ? Popup.CloseOnEscape : Popup.NoAutoClose
    modal: true
    Overlay.modal: Scrim {}
    focus: true
    padding: 0
    width: Math.min(512, (parent ? parent.width : 660) - 32)
    height: Math.min((parent ? parent.height : 720) * 0.9, contentItem.implicitHeight)
    x: parent ? (parent.width - width) / 2 : 0
    y: parent ? (parent.height - height) / 2 : 0
    background: PopSurface {}

    signal savedChanged()
    function currentValues() {
        const entries = configData && configData.entries ? configData.entries : ({})
        let closeAfter = Look.closeAfterOf(lookData)
        if (closeAfter === 0) closeAfter = null
        else if (closeAfter === null)
            closeAfter = session.closeAfter === 0 ? null : session.closeAfter
        const notifying = !entries["completion.notify"] || entries["completion.notify"].value !== "off"
        return {
            look: {
                themeMode: lookMode,
                style: lookStyle,
                groupTools: lookData.groupTools !== false,
                closeAfter: closeAfter,
            },
            lookTheirs: false,
            config: entries,
            notifying: notifying,
        }
    }
    function answers() {
        const out = ({})
        for (const question of Setup.QUESTIONS) {
            const picked = picks[question.id]
            if (picked !== undefined && picked.length > 0)
                out[question.id] = Setup.answerOf(question, picked)
        }
        return out
    }
    function select(value) {
        const next = Object.assign({}, picks)
        const values = selected.slice()
        const index = values.indexOf(value)
        if (question.multi) {
            if (index === -1) values.push(value)
            else values.splice(index, 1)
        } else {
            values.splice(0, values.length, value)
        }
        next[question.id] = values
        picks = next
    }
    function goNext() {
        if (page + 1 < Setup.QUESTIONS.length) page += 1
        else review()
    }
    /** The plan's changes from the values in force, once those are read. One of yours starts unticked. */
    function capture() {
        planCaptured = configData !== null && configData.loaded === true
        const plan = proposal === "" ? changes
            : Object.assign({ steps: [] }, Proposal.proposalPlan(proposal, defs, planCaptured && configData.entries ? configData.entries : ({})))
        setupSteps = plan.steps.slice()
        left = plan.left ?? []
        planRows = planCaptured ? plan.changes.map((change) => Object.assign({}, change, {
            picked: change.where !== "omp" || !change.theirs,
        })) : []
    }
    function review() {
        capture()
        page = Setup.QUESTIONS.length
    }
    function beginWrite(mode, list) {
        writeMode = mode
        pending = list
        applied = []
        writeIndex = 0
        problem = ""
        sendNext()
    }
    function sendNext() {
        if (writeIndex >= pending.length) {
            pendingKey = ""
            if (writeMode === "undo") {
                session.clearSetupRecord()
                savedChanged()
                close()
            } else {
                if (applied.length > 0)
                    session.keepSetupRecord(JSON.stringify({ at: new Date().toISOString(), changes: applied }))
                if (applied.some((change) => change.key === "completion.notify" && change.to === "on"))
                    session.notify("omp-app", "Notifications are on; this is a test.")
                page = Setup.QUESTIONS.length + 1
                savedChanged()
            }
            return
        }
        const change = pending[writeIndex]
        if (change.where === "look") {
            writeLook(change, writeMode === "undo" ? change.from : change.to)
            applied = applied.concat([change])
            writeIndex += 1
            Qt.callLater(sendNext)
            return
        }
        pendingKey = change.key
        const value = writeMode === "undo"
            ? (change.theirs ? JSON.stringify({ secret: false, value: change.from }) : "unset")
            : JSON.stringify({ secret: false, value: change.to })
        session.writeConfig(change.key, value)
    }
    function writeLook(change, value) {
        const look = Object.assign({}, Look.readLook(session.look))
        if (change.key === "closeAfter") {
            const hours = value === null ? 0 : Number(value)
            session.chooseCloseAfter(hours)
            look.closeAfter = hours === 0 ? "never" : hours
        } else {
            look[change.key] = value
        }
        session.changeLook(JSON.stringify(look))
    }
    function acceptConfigResult() {
        if (pendingKey === "" || session.configSaid === "") return
        let result
        try { result = JSON.parse(session.configSaid) } catch (error) { return }
        if (result.key !== pendingKey) return
        if (result.failed) {
            problem = "Some settings could not be changed: " + result.text + ". What was changed can be undone in Settings → App."
            pendingKey = ""
            if (writeMode !== "undo" && applied.length > 0) {
                session.keepSetupRecord(JSON.stringify({ at: new Date().toISOString(), changes: applied }))
                savedChanged()
            }
            return
        }
        applied = applied.concat([pending[writeIndex]])
        writeIndex += 1
        pendingKey = ""
        Qt.callLater(sendNext)
    }
    function undoSaved() {
        let record
        try { record = JSON.parse(session.setupRecord()) } catch (error) { return }
        if (!record || !Array.isArray(record.changes)) return
        page = Setup.QUESTIONS.length + 1
        beginWrite("undo", record.changes.slice().reverse())
    }
    function toggleChange(index, checked) {
        const next = planRows.slice()
        next[index] = Object.assign({}, next[index], { picked: checked })
        planRows = next
    }
    onOpened: {
        page = 0
        picks = ({})
        problem = ""
        planCaptured = false
        planRows = []
        left = []
        if (proposal !== "") review()
    }
    onClosed: proposal = ""
    Connections {
        target: session
        function onConfigChanged() {
            if (setup.page === Setup.QUESTIONS.length && !setup.planCaptured &&
                setup.configData !== null && setup.configData.loaded === true) setup.capture()
        }
        function onConfigSaidChanged() { setup.acceptConfigResult() }
    }

    contentItem: Flickable {
        id: scroller
        clip: true
        implicitHeight: body.implicitHeight + 32
        contentWidth: width
        contentHeight: body.implicitHeight + 32
        boundsBehavior: Flickable.StopAtBounds
        ScrollBar.vertical: AppScrollBar {}
        Accessible.role: Accessible.Dialog
        Accessible.name: "Set up omp-app"
        // Every page: 16 px inside, 16 px between its head, what it asks and its buttons (the web's `DialogContent`).
        ColumnLayout {
            id: body
            x: 16
            y: 16
            width: scroller.width - 32
            spacing: 16

            // —— The questions, one a page ——
            ColumnLayout {
                visible: setup.question !== null
                Layout.fillWidth: true
                Layout.rightMargin: 24
                spacing: 8
                Label {
                    text: "Set up omp-app · " + (setup.page + 1) + " of " + Setup.QUESTIONS.length
                    color: Theme.t3
                    font.pixelSize: Theme.small
                }
                DialogTitle { Layout.fillWidth: true; text: setup.question ? setup.question.title : "" }
                Label {
                    Layout.fillWidth: true
                    visible: text !== ""
                    text: setup.question && setup.question.detail ? setup.question.detail : ""
                    color: Theme.t3
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
            }
            ColumnLayout {
                visible: setup.question !== null
                Layout.fillWidth: true
                spacing: setup.question && setup.question.multi ? 10 : 8
                Repeater {
                    model: setup.question ? setup.question.options : []
                    delegate: AbstractButton {
                        id: choice
                        required property var modelData
                        readonly property bool several: setup.question !== null && setup.question.multi === true
                        readonly property bool on: setup.selected.indexOf(modelData.value) !== -1
                        Layout.fillWidth: true
                        focusPolicy: Qt.TabFocus
                        Accessible.role: several ? Accessible.CheckBox : Accessible.RadioButton
                        Accessible.name: modelData.label
                        Accessible.checked: on
                        onClicked: setup.select(modelData.value)
                        contentItem: RowLayout {
                            spacing: 10
                            CheckMark { visible: choice.several; Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; ticked: choice.on; keyed: choice.visualFocus }
                            RadioMark { visible: !choice.several; Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; chosen: choice.on; keyed: choice.visualFocus }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 0
                                Label {
                                    Layout.fillWidth: true
                                    Layout.minimumHeight: Theme.px(18)
                                    verticalAlignment: Text.AlignVCenter
                                    text: choice.modelData.label
                                    color: Theme.t1
                                    font.pixelSize: Theme.body
                                    wrapMode: Text.Wrap
                                }
                                Label {
                                    Layout.fillWidth: true
                                    visible: text !== ""
                                    text: choice.modelData.detail || ""
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                    wrapMode: Text.Wrap
                                }
                            }
                        }
                    }
                }
            }
            RowLayout {
                visible: setup.question !== null
                Layout.fillWidth: true
                Layout.topMargin: 8
                spacing: 8
                AppButton { size: "sm"; variant: "ghost"; text: "Back"; enabled: setup.page > 0; onClicked: setup.page -= 1 }
                Item { Layout.fillWidth: true }
                AppButton {
                    size: "sm"
                    variant: "ghost"
                    text: "Skip"
                    onClicked: {
                        const next = Object.assign({}, setup.picks)
                        next[setup.question.id] = []
                        setup.picks = next
                        setup.goNext()
                    }
                }
                AppButton { size: "sm"; text: "Next"; enabled: setup.selected.length > 0; onClicked: setup.goNext() }
            }

            // —— What would change ——
            ColumnLayout {
                visible: setup.planning
                Layout.fillWidth: true
                Layout.rightMargin: 24
                spacing: 8
                DialogTitle { Layout.fillWidth: true; text: setup.proposal === "" ? "Your setup" : "omp's proposal" }
                Label {
                    Layout.fillWidth: true
                    visible: setup.planCaptured
                    text: setup.planRows.length > 0
                        ? "These settings change when you press Apply. Untick any to keep it as it is. Settings → App → Undo setup puts them all back."
                        : setup.proposal === "" ? "Nothing to change: the settings already match your answers."
                        : "Nothing to change: the settings already are as proposed."
                    color: Theme.t3
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
            }
            BusyIndicator { visible: setup.planning && !setup.planCaptured; running: visible; implicitWidth: 20; implicitHeight: 20 }
            ColumnLayout {
                visible: setup.planning && setup.planRows.length > 0
                Layout.fillWidth: true
                spacing: 8
                Repeater {
                    model: setup.planRows
                    delegate: AbstractButton {
                        id: changeRow
                        required property int index
                        required property var modelData
                        readonly property string named: Setup.settingName(modelData.key)
                        readonly property string words: (named === modelData.key && modelData.label !== undefined ? "omp: " + modelData.label.toLowerCase() : named)
                            + ": " + Setup.settingWords(modelData.key, modelData.from) + " → " + Setup.settingWords(modelData.key, modelData.to)
                        Layout.fillWidth: true
                        focusPolicy: Qt.TabFocus
                        Accessible.role: Accessible.CheckBox
                        Accessible.name: words
                        Accessible.checked: modelData.picked
                        onClicked: setup.toggleChange(index, !modelData.picked)
                        contentItem: RowLayout {
                            spacing: 10
                            CheckMark { Layout.alignment: Qt.AlignTop; Layout.topMargin: 2; ticked: changeRow.modelData.picked; keyed: changeRow.visualFocus }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 0
                                Label {
                                    Layout.fillWidth: true
                                    Layout.minimumHeight: Theme.px(18)
                                    verticalAlignment: Text.AlignVCenter
                                    text: changeRow.words
                                    color: Theme.t1
                                    font.pixelSize: Theme.body
                                    wrapMode: Text.Wrap
                                }
                                Label {
                                    Layout.fillWidth: true
                                    visible: text !== ""
                                    text: changeRow.modelData.why ?? ""
                                    textFormat: Text.PlainText
                                    color: Theme.t2
                                    font.pixelSize: Theme.small
                                    wrapMode: Text.Wrap
                                }
                                Label {
                                    Layout.fillWidth: true
                                    visible: text !== ""
                                    text: changeRow.modelData.where === "look" ? "In this app." : changeRow.modelData.theirs ? "You set this yourself." : ""
                                    color: Theme.t3
                                    font.pixelSize: Theme.small
                                    wrapMode: Text.Wrap
                                }
                            }
                        }
                    }
                }
            }
            Label {
                Layout.fillWidth: true
                visible: setup.planning && setup.left.length > 0
                text: "Left out:\n" + setup.left.map((why) => "• " + why).join("\n")
                textFormat: Text.PlainText
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            Label { Layout.fillWidth: true; visible: setup.planning && setup.problem !== ""; text: setup.problem; color: Theme.bad; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
            RowLayout {
                visible: setup.planning
                Layout.fillWidth: true
                Layout.topMargin: 8
                spacing: 8
                AppButton { size: "sm"; variant: "ghost"; text: "Change answers"; visible: setup.proposal === ""; onClicked: setup.page = 0 }
                Item { Layout.fillWidth: true }
                BusyIndicator { visible: setup.pendingKey !== ""; running: visible; implicitWidth: 20; implicitHeight: 20 }
                AppButton { size: "sm"; variant: "ghost"; text: "Cancel"; onClicked: setup.close() }
                AppButton {
                    size: "sm"
                    text: "Apply"
                    enabled: setup.planCaptured && setup.pendingKey === ""
                    onClicked: setup.beginWrite("apply", setup.planRows.filter((change) => change.picked))
                }
            }

            // —— Done: what is next ——
            ColumnLayout {
                visible: setup.made
                Layout.fillWidth: true
                Layout.rightMargin: 24
                spacing: 8
                DialogTitle { Layout.fillWidth: true; text: "omp-app is set up" }
                Label {
                    Layout.fillWidth: true
                    text: setup.problem !== "" ? setup.problem : setup.applied.length === 0 ? "No settings changed."
                        : setup.applied.length + " " + (setup.applied.length === 1 ? "setting" : "settings") + " changed. Settings → App → Undo setup puts them back."
                    color: setup.problem === "" ? Theme.t3 : Theme.bad
                    font.pixelSize: Theme.body
                    wrapMode: Text.Wrap
                }
            }
            ColumnLayout {
                // Not shown empty: a column whose every part is hidden keeps the height they had.
                visible: setup.made && (setup.setupSteps.length > 0 || setup.proposal === "")
                Layout.fillWidth: true
                spacing: 12
                component Next: Label { Layout.fillWidth: true; color: Theme.t1; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
                Next { visible: setup.setupSteps.indexOf("notifications") !== -1; text: "Notifications are on here; a test one is on its way." }
                Next {
                    visible: setup.setupSteps.indexOf("notifications-elsewhere") !== -1
                    text: "On your other devices, open the app and turn on Settings → App → Notifications there."
                }
                RowLayout {
                    visible: setup.setupSteps.indexOf("sign-in") !== -1
                    Layout.fillWidth: true
                    spacing: 12
                    Next { text: "If you have not yet, sign in to a model provider: Settings → Providers." }
                    AppButton { size: "sm"; variant: "ghost"; text: "Open Settings"; onClicked: { setup.close(); setup.providers() } }
                }
                RowLayout {
                    visible: setup.proposal === "" && setup.defs.length > 0
                    Layout.fillWidth: true
                    spacing: 12
                    Next { text: "Fine-tune with omp: a new chat where omp asks a few more questions and proposes omp settings, which you review here before anything changes." }
                    AppButton {
                        size: "sm"
                        variant: "secondary"
                        text: "Fine-tune with omp"
                        onClicked: { const text = Proposal.interviewPrompt(setup.defs); setup.close(); setup.interview(text) }
                    }
                }
            }
            RowLayout {
                visible: setup.made
                Layout.fillWidth: true
                Layout.topMargin: 8
                Item { Layout.fillWidth: true }
                AppButton { size: "sm"; text: "Done"; onClicked: setup.close() }
            }
        }
        // The × in the dialog's corner.
        AppButton {
            x: scroller.width - width - 8
            y: 8
            size: "sm"
            variant: "ghost"
            shape: "x"
            iconSize: 16
            implicitWidth: 28
            leftPadding: 0
            rightPadding: 0
            Accessible.name: "Close"
            onClicked: setup.close()
        }
    }
}
