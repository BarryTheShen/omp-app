import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "attach.mjs" as Attach
import "sent.mjs" as Sent
import "threads.mjs" as T

// A thread in Workbench's list, as the web app's (`ThreadRow` of `WorkbenchPanel.tsx`): its kind's mark, lit amber while
// it waits on you and in the accent while its chat added something since you read it; its title and how long ago it
// moved (a pin before it when pinned); under them the questions for you, what you have to do yourself or how far it is, how many of its sub-threads
// are closed, the other chats that work in it, and its latest words. A sub-thread sits indented under its parent (`under`). Hovering it shows its actions
// in place of the time: pin, rename (the title becomes a field), its kind and close or reopen.
Rectangle {
    id: row
    required property var bench
    required property var thread
    property bool under: false
    property var subs: null
    property string partOf: ""
    /** The names of the other chats that work in it; none for a thread of one chat. */
    property var sharedWith: []
    property bool editable: true
    signal opened()

    readonly property bool waiting: T.waitsOnYou(thread)
    readonly property bool fresh: T.isNew(thread)
    /** When its work is there, or was due (`T.dueOf`); null for none. */
    readonly property var due: T.dueOf(thread, bench.etas, bench.now)
    readonly property string lit: T.litOf(waiting, fresh)
    readonly property bool pinned: thread.pinnedAt !== undefined
    /** What waits on you: questions to answer, and things to do yourself (`T.waitsFor`). */
    readonly property var asked: T.waitsFor(thread, bench.types)
    readonly property string questions: T.answerWords(asked.answer) ?? ""
    readonly property string toDo: T.toDoWords(asked.toDo) ?? ""
    readonly property bool canEdit: editable && thread.kind !== "briefing"
    readonly property bool showActions: editable && (hover.hovered || actions.activeFocus || choosing) && !renaming
    /** The menu of kinds is open: the pointer on it is off the row, whose actions it belongs to. */
    property bool choosing: false
    property bool renaming: false
    // The keys are on this row (Workbench's Up and Down): an outline, as the web's focus ring.
    property bool keyed: false
    // The thread shown beside the list (Dashboard's Workbench): marked as a list marks where you are, a filled row with
    // a bar at its edge (`DashboardWorkbench.tsx`).
    property bool reading: false

    readonly property color warned: Theme.faded(Theme.warnBase, 0.05)
    implicitHeight: column.implicitHeight + 16
    radius: Theme.radius(6)
    color: hover.hovered && !renaming ? Theme.l1 : reading ? (waiting ? Qt.tint(Theme.l2, warned) : Theme.l2) : waiting ? warned : "transparent"
    border.width: keyed ? 1 : 0
    border.color: Theme.accent
    Accessible.role: Accessible.Button
    Accessible.name: thread.title + ", " + T.STATE_LABELS[thread.state] + (pinned ? ", pinned" : "")
                     + (waiting ? ", waiting on you: " + [questions, toDo].filter((words) => words !== "").join(", ") : "") + (due !== null ? ", " + due.text : "")
                     + (fresh ? ", new since you read it" : "")
                     + (partOf !== "" ? ", sub-thread of " + partOf : "")
                     + (sharedWith.length > 0 ? ", shared " + T.withWords(sharedWith) : "")

    // What waits on you, as a bar on the row's left edge; the thread being read has one in the accent (the web's
    // waiting bar is drawn over it).
    Rectangle { visible: row.waiting || row.reading; width: 2; height: parent.height; color: row.waiting ? Theme.warnBase : Theme.accent }
    Rectangle { visible: row.under; x: -8; width: 1; height: parent.height; color: Theme.l2 }

    HoverHandler { id: hover; acceptedDevices: Theme.pointers }
    TapHandler { enabled: !row.renaming; onTapped: row.opened() }

    ColumnLayout {
        id: column
        x: 8
        y: 8
        width: parent.width - 16
        spacing: 4
        RowLayout {
            Layout.fillWidth: true
            spacing: 6
            Icon {
                shape: row.bench.kindIcon(row.thread.kind)
                size: 14
                color: row.lit === "waits" ? Theme.warn : row.lit === "news" ? Theme.accentInk : Theme.t3
                ToolTip.visible: markHover.hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: T.kindLabel(row.thread.kind) + (row.lit === "waits" ? ", waiting on you" : row.lit === "news" ? ", new since you read it" : "")
                HoverHandler { id: markHover }
            }
            Label {
                Layout.fillWidth: true
                visible: !row.renaming
                text: row.thread.title
                color: Theme.t1
                font.pixelSize: Theme.px(13)
                font.weight: row.fresh ? Font.DemiBold : Font.Medium
                elide: Text.ElideRight
            }
            // Made as the title is edited: the field and the actions of each row, which few rows ever show, were half of
            // the time a list took to come.
            Loader {
                Layout.fillWidth: true
                active: row.renaming
                visible: active
                sourceComponent: renameField
                onLoaded: {
                    item.text = row.thread.title
                    item.forceActiveFocus()
                    item.selectAll()
                }
            }
            Component { id: renameField; TextField {
                maximumLength: 200
                color: Theme.t1
                font.pixelSize: Theme.px(13)
                Accessible.name: "Thread name"
                background: Rectangle { implicitHeight: 26; radius: Theme.radius(6); color: Theme.panel; border.color: Theme.accent }
                property bool done: false
                function finish(value) {
                    if (done) return
                    done = true
                    row.renaming = false
                    const next = value === null ? "" : value.trim()
                    if (next !== "" && next !== row.thread.title) row.bench.edit("setTitle", { id: row.thread.id, title: next })
                }
                Keys.onReturnPressed: finish(text)
                Keys.onEnterPressed: finish(text)
                Keys.onEscapePressed: finish(null)
                onActiveFocusChanged: if (!activeFocus && visible) finish(text)
            } }
            Icon { visible: row.pinned && !row.renaming; shape: "pin-filled"; size: 12; color: Theme.t3 }
            Label {
                visible: !row.renaming
                opacity: row.showActions ? 0 : 1
                text: row.thread.sending === true ? T.SENDING : T.sinceText(row.thread.updatedAt, row.bench.now)
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                ToolTip.visible: timeHover.hovered && !row.showActions
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: T.whenText(row.thread.updatedAt)
                HoverHandler { id: timeHover }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 20
            visible: row.waiting || row.thread.progress !== null || row.due !== null
            spacing: 8
            Asked {
                visible: row.waiting && row.questions !== ""
                text: row.questions + " for you"
                color: Theme.warn
                background: Rectangle { radius: height / 2; color: Qt.rgba(Theme.warnBase.r, Theme.warnBase.g, Theme.warnBase.b, 0.15) }
            }
            Asked { visible: row.waiting && row.toDo !== ""; text: row.toDo }
            Label {
                visible: row.thread.progress !== null
                text: row.thread.progress ? row.thread.progress.done + "/" + row.thread.progress.total : ""
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
            Rectangle {
                Layout.fillWidth: true
                visible: row.thread.progress !== null
                implicitHeight: 4
                radius: 2
                color: Theme.l2
                Rectangle {
                    height: parent.height
                    radius: 2
                    color: Theme.accentFill
                    width: row.thread.progress ? parent.width * row.thread.progress.done / row.thread.progress.total : 0
                }
            }
            Label {
                visible: row.due !== null
                text: row.due ? row.due.text : ""
                color: row.due && row.due.late ? Theme.warn : Theme.t3
                font.pixelSize: Theme.px(12)
            }
        }
        Label {
            Layout.leftMargin: 20
            visible: row.subs !== null && row.subs.total > 0
            text: row.subs ? row.subs.closed + "/" + row.subs.total + " sub-thread" + (row.subs.total === 1 ? "" : "s") + " closed" : ""
            color: Theme.t3
            font.pixelSize: Theme.px(12)
        }
        Label {
            Layout.fillWidth: true
            Layout.leftMargin: 20
            visible: row.partOf !== "" && !row.under
            text: "Part of " + row.partOf
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            elide: Text.ElideRight
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.leftMargin: 20
            visible: row.sharedWith.length > 0
            spacing: 4
            Icon { shape: "messages-square"; size: 12; color: Theme.t2 }
            Label {
                Layout.fillWidth: true
                text: T.withWords(row.sharedWith)
                textFormat: Text.PlainText
                color: Theme.t2
                font.pixelSize: Theme.px(12)
                elide: Text.ElideRight
            }
        }
        Label {
            Layout.fillWidth: true
            Layout.leftMargin: 20
            visible: row.thread.last !== null
            text: row.thread.last ? Sent.sentSummary(row.thread.last.text, Attach.splitAttached).replace(/\s+/g, " ") : ""
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            elide: Text.ElideRight
        }
    }

    // The row's actions, over the time while the row is hovered: a small icon each, as the web's, so a press anywhere else
    // in the row opens the thread (as words they covered half of a narrow row, and its middle pinned it).
    Rectangle {
        anchors.fill: actions
        visible: actions.visible
        radius: Theme.radius(6)
        color: Theme.panel
    }
    Loader {
        id: actions
        anchors.top: parent.top
        anchors.right: parent.right
        anchors.topMargin: 6
        anchors.rightMargin: 4
        // One still on its way to the server has nothing to change yet.
        active: row.showActions && row.thread.sending !== true
        visible: active
        sourceComponent: rowActions
    }
    Component { id: rowActions; Row {
        spacing: 2
        RowAction {
            shape: row.pinned ? "pin-off" : "pin"
            tip: row.pinned ? "Unpin" : "Pin to the top"
            onClicked: row.bench.edit("setPinned", { id: row.thread.id, pinned: !row.pinned })
        }
        RowAction {
            visible: row.canEdit
            shape: "pencil"
            tip: "Rename"
            onClicked: row.renaming = true
        }
        RowAction {
            id: kindButton
            visible: row.canEdit
            shape: row.bench.kindIcon(row.thread.kind)
            tip: "Kind"
            Accessible.name: "Kind of " + row.thread.title + ": " + T.kindLabel(row.thread.kind)
            property var menu: null
            onClicked: {
                if (menu === null) menu = kindMenu.createObject(kindButton)
                menu.under(kindButton, true)
            }
            Component {
                id: kindMenu
                KindMenu {
                    kind: row.thread.kind
                    bench: row.bench
                    onAboutToShow: row.choosing = true
                    onClosed: row.choosing = false
                    onPicked: (kind) => row.bench.edit("setKind", { id: row.thread.id, kind: kind })
                }
            }
        }
        RowAction {
            shape: row.thread.state === "open" ? "circle-check" : "circle-dot"
            tip: row.thread.state === "open" ? "Close" : "Reopen"
            onClicked: row.bench.edit("setState", { id: row.thread.id, state: row.thread.state === "open" ? "closed" : "open" })
        }
    } }

    // What waits on you, as a quiet pill; the questions' own is amber.
    component Asked: Label {
        color: Theme.t2
        font.pixelSize: Theme.px(12)
        font.weight: Font.Medium
        leftPadding: 6
        rightPadding: 6
        background: Rectangle { radius: height / 2; color: Theme.l2 }
    }

    component RowAction: ToolButton {
        id: action
        property string tip: ""
        property string shape: ""
        implicitWidth: 24
        implicitHeight: 24
        padding: 0
        Accessible.name: tip
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
        contentItem: Item { Icon { anchors.centerIn: parent; shape: action.shape; size: 14; color: action.hovered ? Theme.t1 : Theme.t3 } }
        background: Rectangle { radius: Theme.radius(4); color: action.hovered ? Theme.l2 : "transparent" }
    }
}
