import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "inchat.mjs" as InChat

ToolButton {
    id: chip
    required property var session
    required property var goal
    implicitHeight: 28
    leftPadding: 11
    rightPadding: 11
    visible: InChat.showGoal(goal)
    Accessible.name: visible ? "Goal: " + goal.objective + " (" + (InChat.GOAL_SAID[goal.status] || "") + ")" : "Goal"
    ToolTip.visible: hovered
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: goal ? InChat.GOAL_SAID[goal.status] || "" : ""
    contentItem: RowLayout {
        spacing: 6
        Icon { shape: "target"; size: 14; color: chip.goal && chip.goal.status === "active" ? Theme.accentInk : Theme.t2 }
        Label {
            Layout.maximumWidth: 160
            text: chip.goal ? chip.goal.objective : ""
            color: chip.hovered ? Theme.t1 : Theme.t2
            font.pixelSize: Math.round(Theme.control)
            font.letterSpacing: Theme.tight(Theme.control)
            font.weight: Font.Medium
            elide: Text.ElideRight
        }
    }
    background: Rectangle { radius: Theme.radius(6); color: chip.hovered || detail.visible ? Theme.l1 : "transparent" }
    onClicked: detail.open()

    Popup {
        id: detail
        focus: true
        parent: Overlay.overlay
        x: Math.max(8, Math.min(chip.mapToItem(detail.parent, 0, 0).x, detail.parent.width - width - 8))
        y: Math.max(8, chip.mapToItem(detail.parent, 0, 0).y - height - 6)
        width: Math.min(320, detail.parent ? detail.parent.width - 16 : 320)
        padding: 14
        background: PopSurface { radius: Theme.radius(10) }
        contentItem: ColumnLayout {
            spacing: 10
            Label { Layout.fillWidth: true; text: chip.goal ? chip.goal.objective : ""; color: Theme.t1; font.pixelSize: Theme.px(14); wrapMode: Text.Wrap }
            GridLayout {
                columns: 2
                columnSpacing: 12
                rowSpacing: 4
                Label { text: "State"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { text: chip.goal ? InChat.GOAL_SAID[chip.goal.status] || "" : ""; color: Theme.t2; font.pixelSize: Theme.px(12) }
                Label { text: "Tokens"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { text: chip.goal ? InChat.goalTokens(chip.goal) : ""; color: Theme.t2; font.pixelSize: Theme.px(12) }
                Label { text: "Time"; color: Theme.t3; font.pixelSize: Theme.px(12) }
                Label { text: chip.goal ? InChat.goalTime(chip.goal.timeUsedSeconds) : ""; color: Theme.t2; font.pixelSize: Theme.px(12) }
            }
            Label { visible: chip.session.goalProblem !== ""; Layout.fillWidth: true; text: chip.session.goalProblem; color: Theme.bad; font.pixelSize: Theme.px(12); wrapMode: Text.Wrap }
            RowLayout {
                spacing: 6
                PanelButton { visible: chip.goal && chip.goal.status === "active"; text: "Pause"; outlined: true; onClicked: chip.session.goalOp("pause") }
                PanelButton { visible: chip.goal && (chip.goal.status === "paused" || chip.goal.status === "budget-limited"); text: "Resume"; outlined: true; onClicked: chip.session.goalOp("resume") }
                PanelButton { text: "Drop"; onClicked: { chip.session.goalOp("drop"); detail.close() } }
            }
        }
    }
}
