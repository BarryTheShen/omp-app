import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

import "look.mjs" as Look
import "setup.mjs" as Setup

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
    closePolicy: pendingKey === "" ? Popup.CloseOnEscape : Popup.NoAutoClose
    modal: true
    focus: true
    padding: 0
    width: Math.min(514, (parent ? parent.width : 660) - 32)
    height: Math.min((parent ? parent.height : 720) * 0.9, contentItem.implicitHeight + 2)
    x: parent ? (parent.width - width) / 2 : 0
    y: parent ? (parent.height - height) / 2 : 0
    background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }

    signal savedChanged()
    ButtonGroup { id: questionRadioGroup }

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
    function review() {
        planCaptured = configData !== null && configData.loaded === true
        setupSteps = changes.steps.slice()
        planRows = planCaptured ? changes.changes.map((change) => Object.assign({}, change, {
            picked: change.where !== "omp" || !change.theirs,
        })) : []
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
    }
    Connections {
        target: session
        function onConfigChanged() {
            if (setup.page === Setup.QUESTIONS.length && !setup.planCaptured &&
                setup.configData !== null && setup.configData.loaded === true) {
                setup.planRows = setup.changes.changes.map((change) => Object.assign({}, change, {
                    picked: change.where !== "omp" || !change.theirs,
                }))
                setup.setupSteps = setup.changes.steps.slice()
                setup.planCaptured = true
            }
        }
        function onConfigSaidChanged() { setup.acceptConfigResult() }
    }

    contentItem: ColumnLayout {
        spacing: 0
        Accessible.role: Accessible.Dialog
        Accessible.name: "Set up omp-app"
        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 22
            Layout.rightMargin: 18
            Layout.topMargin: 18
            Layout.bottomMargin: 6
            spacing: 8
            RowLayout {
                Layout.fillWidth: true
                Label {
                    Layout.fillWidth: true
                    text: setup.page < Setup.QUESTIONS.length
                        ? "Set up omp-app · " + (setup.page + 1) + " of " + Setup.QUESTIONS.length
                        : setup.page === Setup.QUESTIONS.length ? "" : ""
                    color: Theme.t3
                    font.pixelSize: Theme.small
                }
                AppButton {
                    size: "sm"
                    variant: "ghost"
                    text: "×"
                    Accessible.name: "Close"
                    onClicked: setup.close()
                }
            }
            Label {
                Layout.fillWidth: true
                visible: setup.page < Setup.QUESTIONS.length
                text: setup.question ? setup.question.title : ""
                color: Theme.t1
                font.pixelSize: Theme.px(15)
                font.weight: Font.Medium
                wrapMode: Text.Wrap
            }
            Label {
                Layout.fillWidth: true
                visible: setup.page < Setup.QUESTIONS.length && setup.question && setup.question.detail !== undefined
                text: setup.question && setup.question.detail ? setup.question.detail : ""
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 22
            Layout.rightMargin: 22
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            spacing: 8
            visible: setup.page < Setup.QUESTIONS.length
            Repeater {
                model: setup.question ? setup.question.options : []
                delegate: Item {
                    id: optionRow
                    required property var modelData
                    Layout.fillWidth: true
                    implicitHeight: setup.question && setup.question.multi ? checkChoice.implicitHeight : radioChoice.implicitHeight
                    CheckBox {
                        id: checkChoice
                        visible: setup.question !== null && setup.question.multi === true
                        width: parent.width
                        padding: 0
                        leftPadding: 26
                        implicitHeight: Math.max(optionRow.modelData.detail !== undefined ? contentItem.implicitHeight + 4 : 26, contentItem.implicitHeight)
                        checked: setup.selected.indexOf(optionRow.modelData.value) !== -1
                        Accessible.name: optionRow.modelData.label
                        onClicked: setup.select(optionRow.modelData.value)
                        indicator: Rectangle {
                            implicitWidth: 20
                            implicitHeight: 20
                            radius: Theme.radius(4)
                            color: "transparent"
                            border.color: checkChoice.checked ? Theme.accentFill : Theme.l4
                            Rectangle {
                                anchors.centerIn: parent
                                visible: checkChoice.checked
                                width: 10
                                height: 10
                                radius: 2
                                color: Theme.accentFill
                            }
                        }
                        contentItem: ColumnLayout {
                            spacing: 1
                            Label { Layout.fillWidth: true; text: optionRow.modelData.label; color: Theme.t1; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
                            Label { Layout.fillWidth: true; visible: optionRow.modelData.detail !== undefined; text: optionRow.modelData.detail || ""; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                        }
                    }
                    RadioButton {
                        id: radioChoice
                        visible: !setup.question || !setup.question.multi
                        width: parent.width
                        padding: 0
                        leftPadding: 26
                        implicitHeight: Math.max(optionRow.modelData.detail !== undefined ? contentItem.implicitHeight + 4 : 26, contentItem.implicitHeight)
                        ButtonGroup.group: questionRadioGroup
                        checked: setup.selected.indexOf(optionRow.modelData.value) !== -1
                        Accessible.name: optionRow.modelData.label
                        onClicked: setup.select(optionRow.modelData.value)
                        indicator: Rectangle {
                            implicitWidth: 20
                            implicitHeight: 20
                            radius: 10
                            color: "transparent"
                            border.color: radioChoice.checked ? Theme.accentFill : Theme.l4
                            Rectangle {
                                anchors.centerIn: parent
                                visible: radioChoice.checked
                                width: 8
                                height: 8
                                radius: 4
                                color: Theme.accentFill
                            }
                        }
                        contentItem: ColumnLayout {
                            spacing: 1
                            Label { Layout.fillWidth: true; text: optionRow.modelData.label; color: Theme.t1; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
                            Label { Layout.fillWidth: true; visible: optionRow.modelData.detail !== undefined; text: optionRow.modelData.detail || ""; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
                        }
                    }
                }
            }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 22
            Layout.rightMargin: 22
            Layout.topMargin: 8
            Layout.bottomMargin: 18
            spacing: 12
            visible: setup.page === Setup.QUESTIONS.length
            Label { text: "Your setup"; color: Theme.t1; font.pixelSize: Theme.px(16); font.weight: Font.Medium }
            Label {
                Layout.fillWidth: true
                visible: setup.planCaptured && setup.planRows.length > 0
                text: "These settings change when you press Apply. Untick any to keep it as it is. Settings → App → Undo setup puts them all back."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            Label {
                Layout.fillWidth: true
                visible: setup.planCaptured && setup.planRows.length === 0
                text: "Nothing to change: the settings already match your answers."
                color: Theme.t3
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            BusyIndicator { visible: !setup.planCaptured; running: visible; implicitWidth: 20; implicitHeight: 20 }
            Repeater {
                model: setup.planRows
                delegate: RowLayout {
                    required property int index
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 10
                    CheckBox {
                        id: proposalCheck
                        checked: modelData.picked
                        onToggled: setup.toggleChange(index, checked)
                        indicator: Rectangle {
                            implicitWidth: 20
                            implicitHeight: 20
                            radius: Theme.radius(4)
                            color: "transparent"
                            border.color: proposalCheck.checked ? Theme.accentFill : Theme.l4
                            Rectangle {
                                anchors.centerIn: parent
                                visible: proposalCheck.checked
                                width: 10
                                height: 10
                                radius: 2
                                color: Theme.accentFill
                            }
                        }
                    }
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 2
                        Label {
                            Layout.fillWidth: true
                            text: Setup.settingName(modelData.key) + ": " +
                                Setup.settingWords(modelData.key, modelData.from) + " → " +
                                Setup.settingWords(modelData.key, modelData.to)
                            color: Theme.t1
                            font.pixelSize: Theme.body
                            wrapMode: Text.Wrap
                        }
                        Label {
                            Layout.fillWidth: true
                            visible: modelData.where === "omp" && modelData.theirs
                            text: "You set this yourself."
                            color: Theme.t3
                            font.pixelSize: Theme.small
                            wrapMode: Text.Wrap
                        }
                        Label {
                            Layout.fillWidth: true
                            visible: modelData.where === "look"
                            text: "In this browser."
                            color: Theme.t3
                            font.pixelSize: Theme.small
                        }
                    }
                }
            }
            Label { Layout.fillWidth: true; visible: setup.problem !== ""; text: setup.problem; color: Theme.bad; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 22
            Layout.rightMargin: 22
            Layout.topMargin: 8
            Layout.bottomMargin: 18
            spacing: 12
            visible: setup.page === Setup.QUESTIONS.length + 1
            Label { text: "omp-app is set up"; color: Theme.t1; font.pixelSize: Theme.px(16); font.weight: Font.Medium }
            Label {
                Layout.fillWidth: true
                text: setup.problem !== "" ? setup.problem :
                    setup.applied.length === 0 ? "No settings changed." :
                    setup.applied.length + " " + (setup.applied.length === 1 ? "setting" : "settings") +
                    " changed. Settings → App → Undo setup puts them back."
                color: setup.problem === "" ? Theme.t2 : Theme.bad
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Label {
                Layout.fillWidth: true
                visible: setup.setupSteps.indexOf("notifications-elsewhere") !== -1
                text: "On your other devices, open the app and turn on Settings → App → Notifications there."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Label {
                Layout.fillWidth: true
                visible: setup.setupSteps.indexOf("notifications") !== -1
                text: "Notifications are on here; a test one is on its way."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Label {
                Layout.fillWidth: true
                visible: setup.setupSteps.indexOf("sign-in") !== -1
                text: "If you have not yet, sign in to a model provider: Settings → Providers."
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            RowLayout {
                Layout.fillWidth: true
                Item { Layout.fillWidth: true }
                AppButton { size: "sm"; text: "Done"; onClicked: setup.close() }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 14
            Layout.rightMargin: 14
            Layout.bottomMargin: 12
            spacing: 8
            visible: setup.page < Setup.QUESTIONS.length
            AppButton {
                size: "sm"
                variant: "ghost"
                text: "Back"
                enabled: setup.page > 0
                onClicked: setup.page -= 1
            }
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
            AppButton {
                size: "sm"
                text: "Next"
                enabled: setup.selected.length > 0
                onClicked: setup.goNext()
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 14
            Layout.rightMargin: 14
            Layout.bottomMargin: 12
            spacing: 8
            visible: setup.page === Setup.QUESTIONS.length
            AppButton {
                size: "sm"
                variant: "ghost"
                text: "Change answers"
                onClicked: setup.page = 0
            }
            Item { Layout.fillWidth: true }
            AppButton { size: "sm"; variant: "ghost"; text: "Cancel"; onClicked: setup.close() }
            AppButton {
                size: "sm"
                text: "Apply"
                enabled: setup.planCaptured && setup.pendingKey === ""
                onClicked: setup.beginWrite("apply", setup.planRows.filter((change) => change.picked))
            }
        }
        RowLayout {
            visible: setup.pendingKey !== ""
            Layout.fillWidth: true
            Layout.leftMargin: 12
            Layout.rightMargin: 12
            Layout.bottomMargin: 12
            BusyIndicator { running: true; implicitWidth: 20; implicitHeight: 20 }
        }
    }
}
