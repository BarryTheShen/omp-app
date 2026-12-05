import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

Popup {
    id: setup
    property int page: 0
    property var uses: []
    property string approval: ""
    property var waitForReset: null
    property var planRows: []
    property bool planCaptured: false
    property var pending: []
    property var applied: []
    property int writeIndex: 0
    property string writeMode: ""
    property string pendingKey: ""
    property string problem: ""
    property var configData: {
        try { return session.config === "" ? null : JSON.parse(session.config) }
        catch (error) { return null }
    }
    readonly property var changes: makePlan()
    closePolicy: pendingKey === "" ? Popup.CloseOnEscape : Popup.NoAutoClose
    modal: true
    focus: true
    padding: 0
    width: Math.min(620, (parent ? parent.width : 660) - 32)
    height: Math.min(680, (parent ? parent.height : 720) - 32)
    x: parent ? (parent.width - width) / 2 : 0
    y: parent ? (parent.height - height) / 2 : 0
    background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }

    signal savedChanged()
    ButtonGroup { id: approvalGroup }
    ButtonGroup { id: resetGroup }

    function review() {
        planCaptured = configData !== null && configData.loaded === true
        planRows = planCaptured ? changes : []
        page = 3
    }
    function makePlan() {
        const presets = {
            coding: { defaultThinkingLevel: "high", "tools.approvalMode": "write", "todo.eager": "default" },
            writing: { defaultThinkingLevel: "medium", "tools.approvalMode": "write" },
            study: { defaultThinkingLevel: "medium", "tools.approvalMode": "always-ask" },
            parallel: { "task.autoParallel": "suggest", "retry.waitForUsageReset": true, "tools.approvalMode": "yolo" },
            trying: {},
        }
        const target = ({})
        const approvals = ["always-ask", "write", "yolo"]
        const thinking = ["minimal", "low", "medium", "high", "xhigh"]
        for (const use of uses) {
            const preset = presets[use]
            if (!preset) continue
            for (const key of Object.keys(preset)) {
                const value = preset[key]
                if (target[key] === undefined) target[key] = value
                else if (key === "tools.approvalMode")
                    target[key] = approvals[Math.min(approvals.indexOf(target[key]), approvals.indexOf(value))]
                else if (key === "defaultThinkingLevel")
                    target[key] = thinking[Math.max(thinking.indexOf(target[key]), thinking.indexOf(value))]
            }
        }
        if (approval !== "") target["tools.approvalMode"] = approval
        if (waitForReset !== null) target["retry.waitForUsageReset"] = waitForReset
        const out = []
        const entries = configData && configData.entries ? configData.entries : ({})
        for (const key of ["defaultThinkingLevel", "tools.approvalMode", "todo.eager", "task.autoParallel", "retry.waitForUsageReset"]) {
            if (target[key] === undefined) continue
            const entry = entries[key]
            if (entry && entry.secret) continue
            const current = entry ? entry.value : null
            if (current === target[key]) continue
            out.push({ key: key, from: current, to: target[key], theirs: entry !== undefined && entry.source !== "default", picked: !(entry !== undefined && entry.source !== "default") })
        }
        return out
    }
    function settingName(key) {
        const names = {
            defaultThinkingLevel: "omp: thinking level",
            "tools.approvalMode": "omp: ask before acting",
            "todo.eager": "omp: create to-dos by itself",
            "task.autoParallel": "omp: split work across agents",
            "retry.waitForUsageReset": "omp: wait out usage limits",
        }
        return names[key] ?? key
    }
    function settingWords(key, value) {
        if (value === null) return "not set"
        if (typeof value === "boolean") return value ? "on" : "off"
        const words = {
            "always-ask": "before every action",
            write: "before changing files",
            yolo: "never (just work)",
            suggest: "suggest",
            off: "off",
            default: "omp's default",
        }
        return words[String(value)] ?? String(value)
    }
    function beginWrite(mode, changes) {
        writeMode = mode
        pending = changes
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
                page = 4
                savedChanged()
            }
            return
        }
        const change = pending[writeIndex]
        pendingKey = change.key
        const value = writeMode === "undo" ? (change.theirs ? JSON.stringify({ secret: false, value: change.from }) : "unset")
                                            : JSON.stringify({ secret: false, value: change.to })
        session.writeConfig(change.key, value)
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
        page = 4
        beginWrite("undo", record.changes.slice().reverse())
    }
    onOpened: {
        page = 0
        uses = []
        approval = ""
        waitForReset = null
        problem = ""
        planCaptured = false
        planRows = []
    }
    Connections {
        function onConfigChanged() {
            if (setup.page === 3 && !setup.planCaptured && setup.configData !== null && setup.configData.loaded === true) {
                setup.planRows = setup.changes
                setup.planCaptured = true
            }
        }
        target: session
        function onConfigSaidChanged() { setup.acceptConfigResult() }
    }
    contentItem: ColumnLayout {
        spacing: 0
        Accessible.role: Accessible.Dialog
        Accessible.name: "Set up omp-app"
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: 18
            spacing: 4
            Label { text: "Set up omp-app"; color: Theme.t1; font.pixelSize: Theme.title }
            Label { Layout.fillWidth: true; text: setup.page < 3 ? "A few questions about how you use omp, then the settings that fit, shown before anything changes." : setup.page === 3 ? "These settings change when you press Apply. Untick any to keep it as it is. Settings → App → Undo setup puts them all back." : ""; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
        }
        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 18
            spacing: 12
            visible: setup.page === 0
            Label { text: "What will you mostly use omp for?"; color: Theme.t1; font.pixelSize: Theme.px(16) }
            Label { text: "Pick all that fit. This picks a starting point; the next questions adjust it."; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
            Repeater {
                model: [
                    { value: "coding", label: "Coding in a project", detail: "omp thinks hard and asks before changing files" },
                    { value: "writing", label: "Research and writing", detail: "Balanced thinking; asks before changing files" },
                    { value: "study", label: "Study and notes", detail: "Asks before every action, so you see each step" },
                    { value: "parallel", label: "Running many agents at once", detail: "Suggests splitting work; waits out usage limits" },
                    { value: "trying", label: "Just trying it out", detail: "omp's own defaults" },
                ]
                delegate: CheckBox {
                    required property var modelData
                    text: modelData.label + " — " + modelData.detail
                    checked: setup.uses.indexOf(modelData.value) !== -1
                    onToggled: {
                        const next = setup.uses.slice()
                        const index = next.indexOf(modelData.value)
                        if (checked && index === -1) next.push(modelData.value)
                        else if (!checked && index !== -1) next.splice(index, 1)
                        setup.uses = next
                    }
                    contentItem: Text { text: parent.text; color: Theme.t2; font.pixelSize: Theme.body; wrapMode: Text.Wrap; leftPadding: 26; verticalAlignment: Text.AlignVCenter }
                }
            }
            Item { Layout.fillHeight: true }
            RowLayout {
                Layout.fillWidth: true
                Item { Layout.fillWidth: true }
                PanelButton { text: "Skip"; onClicked: setup.page = 1 }
                PanelButton { text: "Next"; enabled: setup.uses.length > 0; onClicked: setup.page = 1 }
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 18
            spacing: 12
            visible: setup.page === 1
            Label { text: "Before omp changes files or runs commands, should it ask you?"; color: Theme.t1; font.pixelSize: Theme.px(16); wrapMode: Text.Wrap }
            Repeater {
                model: [
                    { value: "always-ask", label: "Ask before every action" },
                    { value: "write", label: "Ask before changing files" },
                    { value: "yolo", label: "Just work", detail: "omp's default" },
                ]
                delegate: RadioButton {
                    required property var modelData
                    ButtonGroup.group: approvalGroup
                    text: modelData.detail === undefined ? modelData.label : modelData.label + " — " + modelData.detail
                    checked: setup.approval === modelData.value
                    onClicked: setup.approval = modelData.value
                }
            }
            Item { Layout.fillHeight: true }
            RowLayout {
                Layout.fillWidth: true
                Item { Layout.fillWidth: true }
                PanelButton { text: "Back"; onClicked: setup.page = 0 }
                PanelButton { text: "Skip"; onClicked: setup.page = 2 }
                PanelButton { text: "Next"; enabled: setup.approval !== ""; onClicked: setup.page = 2 }
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 18
            spacing: 12
            visible: setup.page === 2
            Label { text: "When your model's usage limit is reached…"; color: Theme.t1; font.pixelSize: Theme.px(16); wrapMode: Text.Wrap }
            Repeater {
                model: [
                    { value: true, label: "Wait for it to reset, then go on" },
                    { value: false, label: "Stop and tell me", detail: "omp's default" },
                ]
                delegate: RadioButton {
                    required property var modelData
                    ButtonGroup.group: resetGroup
                    text: modelData.detail === undefined ? modelData.label : modelData.label + " — " + modelData.detail
                    checked: setup.waitForReset === modelData.value
                    onClicked: setup.waitForReset = modelData.value
                }
            }
            Item { Layout.fillHeight: true }
            RowLayout {
                Layout.fillWidth: true
                Item { Layout.fillWidth: true }
                PanelButton { text: "Back"; onClicked: setup.page = 1 }
                PanelButton { text: "Skip"; onClicked: setup.review() }
                PanelButton { text: "Next"; enabled: setup.waitForReset !== null; onClicked: setup.review() }
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 18
            spacing: 8
            visible: setup.page === 3
            Label { text: "Your setup"; color: Theme.t1; font.pixelSize: Theme.px(16) }
            BusyIndicator { visible: !setup.planCaptured; running: visible; implicitWidth: 20; implicitHeight: 20 }
            Repeater {
                model: setup.planRows
                delegate: RowLayout {
                    required property int index
                    required property var modelData
                    Layout.fillWidth: true
                    CheckBox {
                        checked: modelData.picked
                        onToggled: {
                            const next = setup.planRows.slice()
                            next[index] = Object.assign({}, modelData, { picked: checked })
                            setup.planRows = next
                        }
                    }
                    Label { Layout.fillWidth: true; text: setup.settingName(modelData.key) + ": " + setup.settingWords(modelData.key, modelData.from) + " → " + setup.settingWords(modelData.key, modelData.to); color: Theme.t2; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                }
            }
            Label { visible: setup.planCaptured && setup.planRows.length === 0; text: "Nothing to change: the settings already match your answers."; color: Theme.t3; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
            Label { visible: setup.problem !== ""; text: setup.problem; color: Theme.bad; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
            Item { Layout.fillHeight: true }
            RowLayout {
                Layout.fillWidth: true
                Item { Layout.fillWidth: true }
                PanelButton { text: "Cancel"; onClicked: setup.close() }
                PanelButton { text: "Back"; onClicked: setup.page = 2 }
                PanelButton { text: "Apply"; enabled: setup.planCaptured && setup.planRows.some((change) => change.picked) && setup.pendingKey === ""; onClicked: setup.beginWrite("apply", setup.planRows.filter((change) => change.picked)) }
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 18
            visible: setup.page === 4
            Label { text: "omp-app is set up"; color: Theme.t1; font.pixelSize: Theme.px(16) }
            Label {
                text: setup.problem !== "" ? setup.problem : setup.applied.length === 0 ? "No settings changed." : setup.applied.length + " " + (setup.applied.length === 1 ? "setting" : "settings") + " changed. Settings → App → Undo setup puts them back."
                color: setup.problem === "" ? Theme.t2 : Theme.bad
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Item { Layout.fillHeight: true }
            PanelButton { text: "Done"; onClicked: setup.close() }
        }
        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
        RowLayout {
            visible: setup.pendingKey !== ""
            Layout.fillWidth: true
            Layout.margins: 12
            BusyIndicator { running: true; implicitWidth: 20; implicitHeight: 20 }
        }
    }
}
