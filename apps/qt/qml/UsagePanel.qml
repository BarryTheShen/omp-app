import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "usage.mjs" as U
import "working.mjs" as W

// Usage, the side column's first panel, as the web's (`panels/usage/UsagePanel.tsx`): the open chat's numbers (its
// context, its whole history from omp's statistics, omp's /session counts), its usage pause, its own budget, and your
// accounts' limits. Read when it shows, every 10 s while a turn runs (the whole chat every minute), at a turn's end and
// 20 s after, when the model changes; the limits come as the server reads them.
ScrollView {
    id: panel
    readonly property Item wheel: SmoothScroll { parent: panel; anchors.fill: parent; z: 10; flickable: panel.contentItem as Flickable }
    required property var session
    /** Whether the panel shows: it reads only then. */
    property bool shown: false
    property real now: Date.now()

    contentWidth: availableWidth
    clip: true

    function parsed(text) {
        try {
            return text === "" ? null : JSON.parse(text)
        } catch (error) {
            return null
        }
    }
    function clock(ms) { return new Date(ms).toLocaleTimeString(Qt.locale(), Locale.ShortFormat) }
    function weekday(ms) { return new Date(ms).toLocaleDateString(Qt.locale(), "dddd") }

    readonly property bool open: session.chatId !== ""
    readonly property var read: parsed(session.chatUsage)
    readonly property var usage: read !== null && read.usage ? read.usage : null
    readonly property var stats: usage !== null ? usage.stats : null
    readonly property string file: stats !== null && stats.sessionFile ? stats.sessionFile : ""
    readonly property var whole: {
        const found = parsed(session.wholeChat)
        return found !== null && found.file === file ? found : null
    }
    readonly property var limits: parsed(session.usageLimits)
    readonly property var parts: parsed(session.usageParts)
    readonly property var said: parsed(session.usageSaid)
    readonly property var status: parsed(session.chatStatus)
    readonly property var usagePause: status !== null && status.usagePause ? status.usagePause : null
    readonly property var model: parsed(session.model)
    readonly property string provider: model !== null && model.provider ? model.provider : ""

    // The file whose whole history was asked for last.
    property string wholeOf: ""

    function readWhole(of) {
        if (of === "") return
        wholeOf = of
        session.readWholeChat(of)
    }
    function readAll() {
        if (!open) return
        session.readUsage()
        session.readUsageParts()
        // The chat knows its file before its numbers are here: its whole history is asked for beside them, not after.
        readWhole(file !== "" ? file : session.chatFile())
        now = Date.now()
    }
    // Hidden, the panel lets go of the chat's numbers it follows on a server with the status hub.
    onShownChanged: shown ? readAll() : session.stopUsage()
    onFileChanged: if (shown && file !== wholeOf) readWhole(file)
    Connections {
        target: panel.session
        function onChatIdChanged() {
            if (!panel.shown) return
            if (!panel.open) panel.session.stopUsage()
            panel.readAll()
        }
        function onModelChanged() {
            if (panel.shown && panel.open) panel.session.readUsage()
        }
        // A turn's end: the numbers again, and the whole chat once more a little later (omp's statistics wait for it).
        function onWorkingChanged() {
            if (!panel.shown || !panel.open) return
            panel.session.readUsage()
            if (!panel.session.working && panel.file !== "") {
                panel.session.readWholeChat(panel.file)
                wholeAgain.restart()
            }
        }
        // A fresh reading of the limits moves the chat's part of its window on.
        function onUsageLimitsChanged() {
            if (panel.shown && panel.open) panel.session.readUsageParts()
        }
        function onUsageSaidChanged() {
            const said = panel.parsed(panel.session.usageSaid)
            if (said !== null && said.what === "budget" && !said.problem) panel.session.readUsageParts()
        }
    }
    Timer {
        interval: 10000
        repeat: true
        running: panel.shown && panel.open && panel.session.working
        onTriggered: panel.session.readUsage()
    }
    Timer {
        interval: 60000
        repeat: true
        running: panel.shown && panel.open && panel.session.working && panel.file !== ""
        onTriggered: panel.session.readWholeChat(panel.file)
    }
    Timer {
        id: wholeAgain
        interval: 20000
        onTriggered: if (panel.shown && panel.file !== "") panel.session.readWholeChat(panel.file)
    }
    // "resets in" moves on.
    Timer {
        interval: 60000
        repeat: true
        running: panel.shown
        onTriggered: panel.now = Date.now()
    }

    component SectionTitle: Label {
        color: Theme.t3
        font.pixelSize: Theme.px(12)
        font.weight: Font.Medium
    }
    component Note: Label {
        Layout.fillWidth: true
        color: Theme.t3
        font.pixelSize: Theme.px(12)
        wrapMode: Text.Wrap
    }
    component Divider: Rectangle {
        Layout.fillWidth: true
        implicitHeight: 1
        color: Theme.l2
    }
    // A labelled group of numbers (`{title, rows: [[label, value, exact?]], note}`); a rounded value shows its exact
    // one on hover.
    component Numbers: ColumnLayout {
        id: group
        property var info: ({ title: "", rows: [], note: "" })
        Layout.fillWidth: true
        spacing: 4
        Label { text: group.info.title; color: Theme.t1; font.pixelSize: Theme.px(13); font.weight: Font.Medium }
        ColumnLayout {
            visible: group.info.rows.length > 0
            Layout.fillWidth: true
            spacing: 2
            Repeater {
                model: group.info.rows
                delegate: RowLayout {
                    required property var modelData
                    Layout.fillWidth: true
                    Label { Layout.fillWidth: true; text: modelData[0]; color: Theme.t3; font.pixelSize: Theme.px(13) }
                    Label {
                        text: modelData[1]
                        color: Theme.t1
                        font.pixelSize: Theme.px(13)
                        HoverHandler { id: exactHover }
                        ToolTip.visible: exactHover.hovered && modelData.length > 2 && modelData[2] !== modelData[1]
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: modelData.length > 2 ? modelData[2] : ""
                    }
                }
            }
        }
        Note { visible: group.info.note !== ""; text: group.info.note }
    }
    // A bar of a share used: filled to its percent, in the tone its share calls for.
    component Bar: Rectangle {
        property real percent: 0
        property string tone: "normal"
        Layout.fillWidth: true
        implicitHeight: 6
        radius: 3
        color: Theme.l2
        Rectangle {
            width: parent.width * Math.min(100, Math.max(0, parent.percent)) / 100
            height: parent.height
            radius: 3
            color: parent.tone === "danger" ? Theme.badBase : parent.tone === "warning" ? Theme.warnBase : Theme.accentInk
        }
    }
    // Why a percent or its switch did not take.
    component Wrong: Label {
        required property PercentSwitch from
        visible: text !== ""
        Layout.fillWidth: true
        text: from.mistake !== "" ? from.mistake : from.problem
        textFormat: Text.PlainText
        color: Theme.bad
        font.pixelSize: Theme.px(12)
        wrapMode: Text.Wrap
    }
    // A percent field and its switch: the usage pause's and the budget's.
    component PercentSwitch: ColumnLayout {
        id: field
        property string label: ""
        property string fieldName: ""
        property bool checkedNow: false
        property bool enabledNow: true
        property string shownValue: ""
        property string draft: ""
        property bool editing: false
        /** Why the server refused it, and what is wrong with the percent typed. */
        property string problem: ""
        property string mistake: ""
        onProblemChanged: if (problem !== "") turn.follow()
        signal turned(bool turnedOn, int percent)
        signal changedTo(int percent)
        function commit() {
            if (!editing) return
            const percent = U.percentOf(draft)
            if (percent === null) {
                mistake = "Type a whole number from 1 to 100."
                return
            }
            editing = false
            if (checkedNow) changedTo(percent)
        }
        Layout.fillWidth: true
        spacing: 8
        RowLayout {
            Layout.fillWidth: true
            Label { Layout.fillWidth: true; text: field.label; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
            AppSwitch {
                id: turn
                on: field.checkedNow
                enabled: field.enabledNow
                focusPolicy: Qt.TabFocus
                Accessible.name: field.label
                // It stays as pressed until the server has it, and goes back when that refuses it (`problem`).
                onToggled: {
                    field.mistake = ""
                    if (!checked) {
                        field.turned(false, 0)
                        return
                    }
                    const percent = U.percentOf(field.editing ? field.draft : field.shownValue)
                    if (percent === null) {
                        field.mistake = "Type a whole number from 1 to 100."
                        follow()
                    } else {
                        field.editing = false
                        field.turned(true, percent)
                    }
                }
            }
        }
        RowLayout {
            Layout.topMargin: 2
            spacing: 8
            Label { text: "At"; color: Theme.t2; font.pixelSize: Theme.px(13) }
            TextField {
                implicitWidth: 64
                implicitHeight: 32
                horizontalAlignment: Text.AlignRight
                enabled: field.enabledNow
                inputMethodHints: Qt.ImhDigitsOnly
                text: field.editing ? field.draft : field.shownValue
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                Accessible.name: field.fieldName
                background: Rectangle { radius: Theme.radius(8); color: "transparent"; border.color: field.mistake !== "" && field.editing ? Theme.bad : Theme.l3 }
                onTextEdited: {
                    field.editing = true
                    field.draft = text
                    field.mistake = ""
                }
                onEditingFinished: field.commit()
            }
            Label { text: "% of its provider's 5-hour window"; color: Theme.t2; font.pixelSize: Theme.px(13) }
        }
    }

    ColumnLayout {
        width: panel.availableWidth
        spacing: 0

        // This chat
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 12
            SectionTitle { text: "This chat" }
            Label {
                visible: !panel.open || panel.usage === null
                Layout.fillWidth: true
                text: !panel.open ? "Open a chat to see its usage." : panel.read !== null && panel.read.problem ? panel.read.problem : "Reading…"
                WaitProbe { name: "usage: this chat"; screen: "usage"; waiting: panel.open && panel.usage === null && !(panel.read !== null && panel.read.problem) }
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            ColumnLayout {
                visible: panel.open && panel.stats !== null && !!panel.stats.contextUsage
                Layout.fillWidth: true
                spacing: 6
                readonly property var context: panel.stats !== null && panel.stats.contextUsage ? panel.stats.contextUsage : null
                id: contextBox
                RowLayout {
                    Label { Layout.fillWidth: true; text: "Context"; color: Theme.t1; font.pixelSize: Theme.px(13) }
                    Label { text: contextBox.context ? contextBox.context.percent.toFixed(1) + "%" : ""; color: Theme.t1; font.pixelSize: Theme.px(13) }
                }
                Bar {
                    percent: contextBox.context ? contextBox.context.percent : 0
                    Accessible.role: Accessible.ProgressBar
                    Accessible.name: "Context used"
                    Accessible.description: contextBox.context ? U.count(contextBox.context.tokens) + " of " + U.count(contextBox.context.contextWindow) + " tokens" : ""
                }
                Note {
                    text: contextBox.context ? U.short(contextBox.context.tokens) + " of " + U.short(contextBox.context.contextWindow) + " tokens in the model's window" : ""
                }
            }
            Numbers {
                visible: panel.open && panel.file !== ""
                info: U.wholeChatNumbers(panel.whole === null ? undefined : panel.whole)
            }
            Repeater {
                model: panel.open && panel.stats !== null ? U.contextNumbers(panel.stats) : []
                delegate: Numbers {
                    required property var modelData
                    info: modelData
                }
            }
            Note {
                visible: panel.open && panel.stats !== null && panel.stats.tokens.cacheRead > 0
                text: "Each reply sends the conversation to the model again; what it had before comes from the cache, which costs less than new input. So the cache's count grows with every reply."
            }
            Numbers {
                visible: panel.open && panel.usage !== null && panel.usage.tokensPerSecond !== null && panel.usage.tokensPerSecond !== undefined
                info: ({ title: "Last reply", rows: [["Speed", panel.usage && panel.usage.tokensPerSecond ? panel.usage.tokensPerSecond.toFixed(1) + " tokens a second" : ""]], note: "" })
            }
            Note {
                visible: panel.open && panel.stats !== null
                text: "In its context now: omp's /session figures. When omp compacts a chat, a summary takes the place of its older messages; the whole chat still counts them."
            }
        }

        // Pause at the limit
        Divider { visible: panel.open }
        ColumnLayout {
            visible: panel.open
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 8
            readonly property bool marked: panel.usagePause !== null && panel.usagePause.percent !== null && panel.usagePause.percent !== undefined
            readonly property var hold: panel.usagePause !== null && panel.usagePause.hold ? panel.usagePause.hold : null
            id: pauseBox
            objectName: "usage-pause"
            SectionTitle { text: "Pause at the limit" }
            PercentSwitch {
                id: pauseField
                Layout.topMargin: 4
                label: "Pause this chat at its usage limit"
                fieldName: "Pause at this percent"
                checkedNow: pauseBox.marked
                enabledNow: panel.session.chatId !== ""
                shownValue: String(pauseBox.marked ? panel.usagePause.percent : 95)
                onTurned: (turnedOn, percent) => panel.session.setUsagePause(turnedOn ? percent : 0)
                onChangedTo: (percent) => panel.session.setUsagePause(percent)
                problem: panel.said !== null && panel.said.what === "pause" && panel.said.problem ? panel.said.problem : ""
            }
            Note { text: "There, its agents hold at their next step, as with /pause, and the chat goes on when the window resets." }
            Label {
                visible: pauseBox.hold !== null && pauseBox.hold.rule !== "@budget"
                Layout.fillWidth: true
                text: pauseBox.hold !== null ? "Paused " + W.holdLimitWords(panel.usagePause.percent, pauseBox.hold) + " · " + W.holdResumeWords(panel.usagePause.percent, pauseBox.hold, panel.clock) : ""
                color: Theme.warn
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            Wrong { from: pauseField }
        }

        // Its own budget
        Divider { visible: panel.open }
        ColumnLayout {
            visible: panel.open
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 8
            readonly property bool known: panel.parts !== null && panel.parts.budget !== undefined
            readonly property bool set: known && panel.parts.budget !== null
            readonly property var hold: panel.usagePause !== null && panel.usagePause.hold ? panel.usagePause.hold : null
            id: budgetBox
            objectName: "usage-budget"
            SectionTitle { text: "Its own budget" }
            Label {
                readonly property string line: U.partLine(panel.provider === "" ? null : panel.provider, panel.parts !== null && panel.parts.shares ? panel.parts.shares : null, panel.session.chatId)
                visible: line !== ""
                Layout.fillWidth: true
                Layout.topMargin: 4
                text: line
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            PercentSwitch {
                id: budgetField
                label: "Pause this chat after its own part"
                fieldName: "Pause after this chat's own percent"
                checkedNow: budgetBox.set
                enabledNow: budgetBox.known
                shownValue: String(budgetBox.set ? panel.parts.budget : 40)
                onTurned: (turnedOn, percent) => panel.session.setUsageBudget(turnedOn ? percent : 0)
                onChangedTo: (percent) => panel.session.setUsageBudget(percent)
                problem: panel.said !== null && panel.said.what === "budget" && panel.said.problem ? panel.said.problem : ""
            }
            Note { text: "Its part is an estimate: the window's growth between the app's readings, split by what each chat spent. There its agents hold at their next step, as with /pause, and it goes on when the window resets." }
            Label {
                visible: budgetBox.hold !== null && budgetBox.hold.rule === "@budget"
                Layout.fillWidth: true
                text: budgetBox.hold !== null ? "Paused at its own " + (budgetBox.set ? panel.parts.budget : "") + "% · " + W.holdResumeWords(null, budgetBox.hold, panel.clock) : ""
                color: Theme.warn
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            Label {
                visible: panel.parts !== null && !!panel.parts.problem
                Layout.fillWidth: true
                text: panel.parts !== null && panel.parts.problem ? panel.parts.problem : ""
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                wrapMode: Text.Wrap
            }
            Wrong { from: budgetField }
        }

        // Your accounts
        Divider {}
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: 16
            Layout.topMargin: 12
            Layout.bottomMargin: 12
            spacing: 12
            readonly property var result: panel.limits !== null && panel.limits.result ? panel.limits.result : null
            id: accounts
            objectName: "provider-accounts"
            SectionTitle { text: "Your accounts" }
            Label {
                visible: accounts.result === null || accounts.result.state === "unavailable" || (accounts.result.providers || []).length === 0
                Layout.fillWidth: true
                WaitProbe { name: "usage: your accounts"; screen: "usage"; waiting: accounts.result === null && !(panel.limits !== null && panel.limits.problem) }
                text: accounts.result === null ? (panel.limits !== null && panel.limits.problem ? panel.limits.problem : "Reading…")
                    : accounts.result.state === "unavailable" ? accounts.result.reason
                    : "omp reports no usage limits for your accounts."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            Repeater {
                model: accounts.result !== null && accounts.result.state !== "unavailable" ? accounts.result.providers : []
                delegate: ColumnLayout {
                    id: providerBox
                    required property var modelData
                    property bool eachOpen: false
                    readonly property var accountsList: modelData.accounts || []
                    readonly property var pauseSaid: panel.said !== null && panel.said.what === "provider:" + modelData.providerId ? panel.said : null
                    Layout.fillWidth: true
                    spacing: 10
                    RowLayout {
                        Layout.fillWidth: true
                        Label { Layout.fillWidth: true; text: providerBox.modelData.providerId; color: Theme.t1; font.pixelSize: Theme.px(13); font.weight: Font.Medium; elide: Text.ElideRight }
                        PanelButton {
                            visible: providerBox.accountsList.length > 1
                            shape: "chevron-right"
                            shapeTurn: providerBox.eachOpen ? 90 : 0
                            tiny: true
                            text: "Each account"
                            onClicked: providerBox.eachOpen = !providerBox.eachOpen
                        }
                    }
                    Repeater {
                        model: providerBox.modelData.windows
                        delegate: LimitRow {
                            required property var modelData
                            name: providerBox.modelData.providerId
                            window: modelData
                        }
                    }
                    RowLayout {
                        spacing: 8
                        PanelButton {
                            text: "Pause chats"
                            tip: "Pause chats on " + providerBox.modelData.providerId
                            raised: true
                            tiny: true
                            onClicked: panel.session.pauseProvider(providerBox.modelData.providerId, true)
                        }
                        PanelButton {
                            text: "Continue chats"
                            tip: "Continue chats on " + providerBox.modelData.providerId
                            tiny: true
                            onClicked: panel.session.pauseProvider(providerBox.modelData.providerId, false)
                        }
                        Label {
                            visible: providerBox.pauseSaid !== null
                            Layout.fillWidth: true
                            text: providerBox.pauseSaid === null ? ""
                                : providerBox.pauseSaid.problem ? providerBox.pauseSaid.problem
                                : U.providerPauseWords(providerBox.modelData.providerId, providerBox.pauseSaid.paused, providerBox.pauseSaid.chats)
                            color: Theme.t3
                            font.pixelSize: Theme.px(12)
                            wrapMode: Text.Wrap
                        }
                    }
                    // Each account's own windows, under the name `omp usage` gives it.
                    ColumnLayout {
                        visible: providerBox.eachOpen
                        Layout.fillWidth: true
                        Layout.leftMargin: 12
                        spacing: 12
                        Repeater {
                            model: providerBox.eachOpen ? providerBox.accountsList : []
                            delegate: ColumnLayout {
                                id: accountBox
                                required property var modelData
                                Layout.fillWidth: true
                                spacing: 8
                                Label { Layout.fillWidth: true; text: accountBox.modelData.label; color: Theme.t2; font.pixelSize: Theme.px(12); font.weight: Font.Medium; wrapMode: Text.WrapAnywhere }
                                Repeater {
                                    model: accountBox.modelData.windows
                                    delegate: LimitRow {
                                        required property var modelData
                                        name: providerBox.modelData.providerId + " " + accountBox.modelData.label
                                        window: Object.assign({}, modelData, { accounts: 1 })
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Note {
                visible: accounts.result !== null && !!accounts.result.fetchedAt
                text: accounts.result !== null && accounts.result.fetchedAt ? "Updated " + panel.clock(new Date(accounts.result.fetchedAt).getTime()) : ""
            }
        }
    }

    // One usage window: the share used, its words, and when it resets (the clock time on hover).
    component LimitRow: ColumnLayout {
        id: row
        property string name: ""
        property var window: ({})
        readonly property var texts: U.limitTexts(window, panel.now)
        Layout.fillWidth: true
        spacing: 4
        Label { text: row.window.label || ""; color: Theme.t1; font.pixelSize: Theme.px(13) }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8
            Bar {
                percent: row.texts.percent
                tone: row.texts.tone
                Accessible.role: Accessible.ProgressBar
                Accessible.name: row.name + ", " + String(row.window.label || "").toLowerCase() + " limit"
                Accessible.description: row.texts.percentText + ", " + row.texts.below
            }
            Label { text: row.texts.percentText; color: Theme.t1; font.pixelSize: Theme.px(12) }
        }
        Note {
            text: row.texts.below
            HoverHandler { id: resetHover }
            ToolTip.visible: resetHover.hovered
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: U.resetAtWords(row.window.resetsAt, panel.now, panel.clock, panel.weekday)
        }
    }
}
