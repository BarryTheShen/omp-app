import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "details.mjs" as D

// The open chat's progress, as the web's Progress panel (`panels/progress/ProgressPanel.tsx`): its goal (objective,
// state, tokens and time, with Pause, Resume and Drop, or Set a goal…), omp's todo list phase by phase with the task
// it works on, and plan mode with Turn on or off.
ScrollView {
    id: panel
    required property var session
    /** `session.chatDetails`, parsed: `{todos, goal, agents}`. */
    property var details: null
    /** Plan mode (`session.plan`, parsed): `{available, enabled}`, or null. */
    property var plan: null

    contentWidth: availableWidth
    clip: true

    readonly property var todos: details !== null ? details.todos : []
    readonly property var goal: details !== null ? details.goal : null
    readonly property var now: D.currentTask(todos)

    ColumnLayout {
        width: panel.availableWidth
        spacing: 0

        Label {
            visible: panel.session.chatId === ""
            Layout.fillWidth: true
            Layout.margins: 16
            text: "Open a chat to see its progress."
            color: Theme.t3
            font.pixelSize: Theme.px(13)
            wrapMode: Text.Wrap
        }

        // Goal
        ColumnLayout {
            visible: panel.session.chatId !== ""
            Layout.fillWidth: true
            Layout.margins: 16
            spacing: 10
            Label { text: "Goal"; color: Theme.t3; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
            Label {
                visible: !D.showGoal(panel.goal)
                text: "No goal in this chat."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
            }
            PanelButton {
                visible: !D.showGoal(panel.goal)
                text: "Set a goal…"
                outlined: true
                onClicked: goalDialog.open()
            }
            ColumnLayout {
                visible: D.showGoal(panel.goal)
                Layout.fillWidth: true
                spacing: 10
                Accessible.role: Accessible.Grouping
                Accessible.name: "Goal"
                Label {
                    Layout.fillWidth: true
                    text: panel.goal ? panel.goal.objective : ""
                    color: Theme.t1
                    font.pixelSize: Theme.px(14)
                    wrapMode: Text.Wrap
                }
                GridLayout {
                    columns: 2
                    columnSpacing: 12
                    rowSpacing: 4
                    Label { text: "State"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                    Label { text: panel.goal ? (D.GOAL_SAID[panel.goal.status] || "") : ""; color: Theme.t2; font.pixelSize: Theme.px(12) }
                    Label { text: "Tokens"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                    Label { text: panel.goal ? D.goalTokens(panel.goal) : ""; color: Theme.t2; font.pixelSize: Theme.px(12) }
                    Label { text: "Time"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                    Label { text: panel.goal ? D.goalTime(panel.goal.timeUsedSeconds) : ""; color: Theme.t2; font.pixelSize: Theme.px(12) }
                }
                Label {
                    visible: panel.session.goalProblem !== ""
                    Layout.fillWidth: true
                    text: panel.session.goalProblem
                    color: Theme.bad
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                    Accessible.role: Accessible.AlertMessage
                }
                RowLayout {
                    spacing: 8
                    PanelButton {
                        visible: panel.goal !== null && panel.goal.status === "active"
                        text: "Pause"
                        outlined: true
                        onClicked: panel.session.goalOp("pause")
                    }
                    PanelButton {
                        visible: panel.goal !== null && (panel.goal.status === "paused" || panel.goal.status === "budget-limited")
                        text: "Resume"
                        outlined: true
                        onClicked: panel.session.goalOp("resume")
                    }
                    PanelButton {
                        id: dropButton
                        text: "Drop"
                        onClicked: panel.session.goalOp("drop")
                        contentItem: Label {
                            text: dropButton.text
                            color: Theme.bad
                            font.pixelSize: dropButton.font.pixelSize
                            verticalAlignment: Text.AlignVCenter
                        }
                        background: Rectangle {
                            radius: Theme.radius(6)
                            color: dropButton.hovered ? Qt.rgba(Theme.bad.r, Theme.bad.g, Theme.bad.b, 0.15) : Qt.rgba(Theme.bad.r, Theme.bad.g, Theme.bad.b, 0.08)
                        }
                    }
                }
            }
        }

        Rectangle { visible: panel.session.chatId !== ""; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

        // Todos
        ColumnLayout {
            visible: panel.session.chatId !== ""
            Layout.fillWidth: true
            Layout.margins: 16
            spacing: 10
            RowLayout {
                spacing: 8
                Label { text: "Todos"; color: Theme.t3; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
                Label { text: D.doneWords(panel.todos); color: Theme.t3; font.pixelSize: Theme.px(12) }
            }
            Label {
                visible: panel.todos.length === 0 || D.tasksOf(panel.todos).length === 0
                text: "omp keeps no todo list in this chat."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
            }
            Label {
                visible: panel.now !== null
                Layout.fillWidth: true
                textFormat: Text.StyledText
                text: "Now: <font color='" + Theme.t1 + "'>" + (panel.now ? panel.now.content.replace(/&/g, "&amp;").replace(/</g, "&lt;") : "") + "</font>"
                color: Theme.t2
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            Repeater {
                model: D.tasksOf(panel.todos).length > 0 ? panel.todos : []
                delegate: ColumnLayout {
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 4
                    Label { text: modelData.name; color: Theme.t3; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
                    Repeater {
                        model: modelData.tasks
                        delegate: RowLayout {
                            required property var modelData
                            readonly property var said: D.TODO_SAID[modelData.status] || D.TODO_SAID.pending
                            Layout.fillWidth: true
                            spacing: 8
                            Accessible.role: Accessible.ListItem
                            Accessible.name: said.said + ": " + modelData.content
                            // The task's mark: a ring to do, a dot in it now, a tick done, a bar dropped.
                            Rectangle {
                                Layout.alignment: Qt.AlignTop
                                Layout.topMargin: 2
                                implicitWidth: 14
                                implicitHeight: 14
                                radius: 7
                                color: said.mark === "done" ? Theme.ok : "transparent"
                                border.width: said.mark === "done" ? 0 : 1.5
                                border.color: said.mark === "now" ? Theme.accentInk : Theme.t3
                                Rectangle {
                                    visible: said.mark === "now"
                                    anchors.centerIn: parent
                                    width: 6
                                    height: 6
                                    radius: 3
                                    color: Theme.accentInk
                                }
                                Rectangle {
                                    visible: said.mark === "dropped"
                                    anchors.centerIn: parent
                                    width: 7
                                    height: 1.5
                                    color: Theme.t3
                                }
                                Label {
                                    visible: said.mark === "done"
                                    anchors.centerIn: parent
                                    text: "✓"
                                    color: Theme.page
                                    font.pixelSize: Theme.px(10)
                                    font.weight: Font.Bold
                                }
                            }
                            Label {
                                Layout.fillWidth: true
                                text: modelData.content
                                color: said.mark === "now" ? Theme.t1 : said.mark === "todo" ? Theme.t2 : Theme.t3
                                font.pixelSize: Theme.px(14)
                                font.strikeout: said.mark === "done" || said.mark === "dropped"
                                wrapMode: Text.Wrap
                            }
                        }
                    }
                }
            }
        }

        // Plan mode, when omp offers it.
        Rectangle {
            visible: panel.session.chatId !== "" && panel.plan !== null && panel.plan.available === true
            Layout.fillWidth: true
            implicitHeight: 1
            color: Theme.l2
        }
        ColumnLayout {
            visible: panel.session.chatId !== "" && panel.plan !== null && panel.plan.available === true
            Layout.fillWidth: true
            Layout.margins: 16
            spacing: 10
            Label { text: "Plan mode"; color: Theme.t3; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
            RowLayout {
                Layout.fillWidth: true
                spacing: 12
                Label {
                    Layout.fillWidth: true
                    text: panel.plan !== null && panel.plan.enabled ? "On: omp plans and changes nothing until you approve."
                                                                     : "Off: omp works on the chat directly."
                    color: Theme.t2
                    font.pixelSize: Theme.px(13)
                    wrapMode: Text.Wrap
                }
                PanelButton {
                    text: panel.plan !== null && panel.plan.enabled ? "Turn off" : "Turn on"
                    tip: text + "  Alt+Shift+P"
                    outlined: true
                    pressedLook: panel.plan !== null && panel.plan.enabled
                    onClicked: panel.session.setPlanMode(!(panel.plan !== null && panel.plan.enabled))
                }
            }
        }
    }

    // Set a goal (`goal/GoalDialog.tsx`): the objective, and a token budget if wanted.
    Popup {
        id: goalDialog
        parent: Overlay.overlay
        anchors.centerIn: parent
        width: Math.min(440, parent ? parent.width - 48 : 440)
        modal: true
        focus: true
        padding: 20
        onOpened: {
            objective.text = ""
            budget.text = ""
            objective.forceActiveFocus()
        }
        readonly property string budgetWrong: D.budgetProblem(budget.text)
        function submit() {
            if (objective.text.trim() === "" || budgetWrong !== "") return
            panel.session.createGoal(objective.text.trim(), budget.text.trim() === "" ? 0 : Number(budget.text))
            close()
        }
        background: Rectangle { radius: Theme.radius(12); color: Theme.pop; border.color: Theme.l2 }
        contentItem: ColumnLayout {
            spacing: 12
            Label { text: "Set a goal"; color: Theme.t1; font.pixelSize: Theme.px(16); font.weight: Font.DemiBold }
            Label {
                Layout.fillWidth: true
                text: "omp keeps the goal for this chat and works toward it."
                color: Theme.t3
                font.pixelSize: Theme.px(13)
                wrapMode: Text.Wrap
            }
            Label { text: "Objective"; color: Theme.t2; font.pixelSize: Theme.px(13) }
            TextArea {
                id: objective
                Layout.fillWidth: true
                Layout.preferredHeight: 72
                wrapMode: TextEdit.Wrap
                color: Theme.t1
                font.pixelSize: Theme.px(14)
                Accessible.name: "Objective"
                background: Rectangle { radius: Theme.radius(6); color: "transparent"; border.color: objective.activeFocus ? Theme.accent : Theme.l2 }
                Keys.onReturnPressed: (event) => {
                    if (event.modifiers & Qt.ShiftModifier) event.accepted = false
                    else goalDialog.submit()
                }
                // Tab goes on to the budget, as the web's textarea does (a goal's objective holds no tab).
                Keys.onTabPressed: (event) => {
                    budget.forceActiveFocus()
                    event.accepted = true
                }
            }
            Label { text: "Token budget (optional)"; color: Theme.t2; font.pixelSize: Theme.px(13) }
            TextField {
                id: budget
                Layout.fillWidth: true
                inputMethodHints: Qt.ImhDigitsOnly
                color: Theme.t1
                font.pixelSize: Theme.px(14)
                Accessible.name: "Token budget (optional)"
                background: Rectangle { radius: Theme.radius(6); color: "transparent"; border.color: goalDialog.budgetWrong !== "" ? Theme.bad : budget.activeFocus ? Theme.accent : Theme.l2 }
                onAccepted: goalDialog.submit()
            }
            Label {
                visible: goalDialog.budgetWrong !== ""
                text: goalDialog.budgetWrong
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                Accessible.role: Accessible.AlertMessage
            }
            RowLayout {
                Layout.alignment: Qt.AlignRight
                spacing: 8
                PanelButton { text: "Cancel"; outlined: true; onClicked: goalDialog.close() }
                PanelButton {
                    text: "Set goal"
                    outlined: true
                    pressedLook: true
                    enabled: objective.text.trim() !== "" && goalDialog.budgetWrong === ""
                    onClicked: goalDialog.submit()
                }
            }
        }
    }
}
