import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "details.mjs" as D
import "vendor/helpers.mjs" as H

// Over the message box, as on the web: how many questions the chat's threads ask you (it asks them one at a time), how many
// of omp's todos are done and the one it works on (it opens the whole list), and the chat's subagents (it opens the one
// begun last of those that run, else the one that ended last). Nothing while the chat has none of them.
RowLayout {
    id: pills
    /** `session.chatDetails`, parsed: `{todos, goal, agents}`. */
    property var details: null
    property int asked: 0
    signal questionsWanted()
    signal agentWanted()
    readonly property var todos: details !== null && details.todos ? details.todos : []
    readonly property var agents: details !== null && details.agents ? details.agents : []
    readonly property var tasks: D.tasksOf(todos)
    readonly property int done: tasks.filter(D.finished).length
    readonly property var now: D.currentTask(todos)
    visible: asked > 0 || tasks.length > 0 || agents.length > 0
    spacing: 6

    AsksPill { count: pills.asked; onClicked: pills.questionsWanted() }
    BoxPill {
        id: todoPill
        objectName: "todo-pill"
        visible: pills.tasks.length > 0
        shape: "list-checks"
        lead: pills.done + "/" + pills.tasks.length
        text: pills.now === null ? "" : pills.now.content
        Accessible.name: "Todos: " + pills.done + " of " + pills.tasks.length + " done" + (pills.now === null ? "" : ", now: " + pills.now.content)
        onClicked: todoPopup.visible ? todoPopup.close() : todoPopup.open()
        Popup {
            id: todoPopup
            objectName: "todo-list"
            focus: true
            y: -height - 4
            // Inside the window, above the pill.
            margins: 8
            width: 384
            height: Math.min(384, list.implicitHeight + 24)
            padding: 12
            closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutsideParent
            background: PopSurface { radius: Theme.radius(8) }
            contentItem: Flickable {
                SmoothScroll {}
                clip: true
                contentWidth: width
                contentHeight: list.implicitHeight
                boundsBehavior: Flickable.StopAtBounds
                ScrollBar.vertical: AppScrollBar {}
                TodoList { id: list; width: parent.width; phases: pills.todos }
            }
        }
    }
    BoxPill {
        objectName: "agents-pill"
        visible: pills.agents.length > 0
        shape: "bot"
        running: working > 0
        readonly property int working: pills.agents.filter(H.agentRuns).length
        text: H.agentsSaid(working, pills.agents.length + (pills.details?.agentsUnread ?? 0))
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: "Subagents  Alt+A"
        onClicked: pills.agentWanted()
    }
    Item { Layout.fillWidth: true }
}
