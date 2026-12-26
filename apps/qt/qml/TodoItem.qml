import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "dashboard.mjs" as D

// One item of the to-do list, as the web's (`TodoSection.tsx`: `TodoRow`, `TodoEditor`): its tick, its title with what
// stands beside it in small words, and its buttons, which show while the pointer or the keys are on the row. Its editor
// opens under it.
ColumnLayout {
    id: row
    property var item: null
    property bool first: true
    property bool last: true
    /** What the editor holds while it is open on this item (`{ title, notes, list, due, state }`), else null. */
    property var draft: null
    /** It was removed since its editor opened, and stands here only for that: what is written can only be added again. */
    property bool gone: false
    /** Its editor's save is on its way, and why the last one failed. */
    property bool saving: false
    property string problem: ""
    /** Fields to change (`A0.todos.update`), a step up or down in its list, and the editor's new text (null closes it). */
    signal change(var fields)
    signal move(int step)
    signal remove()
    signal edit(var draft)
    /** All its editor's fields, to save. */
    signal saved(var fields)
    signal openChat(string threadId)

    readonly property string title: item !== null ? item.title : ""
    readonly property string state_: item !== null ? item.state : "open"
    readonly property bool over: state_ === "done" || state_ === "dropped"
    readonly property var chat: item !== null ? item.chat : null
    function type(fields) { edit(Object.assign({}, draft, fields)) }
    function save() {
        if (saving || draft.title.trim() === "" || !D.dueOk(draft.due)) return
        saved({
            title: draft.title.trim(), notes: draft.notes, list: draft.list.trim() === "" ? "To do" : draft.list.trim(),
            due: draft.due.trim() === "" ? null : draft.due.trim(), state: draft.state,
        })
    }
    spacing: 0
    Accessible.role: Accessible.ListItem
    Accessible.name: title

    component Tool: AppButton {
        property string tip
        containmentMask: parent !== null && parent.opacity > 0 ? null : Theme.nowhere
        size: "sm"
        variant: "ghost"
        iconSize: 16
        words: Theme.t3
        implicitWidth: 28
        leftPadding: 0
        rightPadding: 0
        Accessible.name: tip + (tip === "Move up" || tip === "Move down" ? ": " : " ") + row.title
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
    }

    RowLayout {
        id: line
        Layout.fillWidth: true
        Layout.topMargin: 6
        Layout.bottomMargin: 6
        spacing: 8
        HoverHandler { id: pointer; acceptedDevices: Theme.pointers }
        CheckBox {
            id: tick
            Layout.alignment: Qt.AlignTop
            Layout.topMargin: 2
            // Its own size: with no words and no padding a CheckBox measures 0 wide, and its box lay over the title's
            // first letter.
            implicitWidth: 16
            implicitHeight: 16
            padding: 0
            focusPolicy: Qt.TabFocus
            checked: row.state_ === "done"
            Accessible.name: "Done: " + row.title
            // The row may show another item once this one is done: it shows that one's state.
            onToggled: {
                row.change({ state: checked ? "done" : "open" })
                checked = Qt.binding(() => row.state_ === "done")
            }
            indicator: CheckMark { ticked: tick.checked; keyed: tick.visualFocus }
            contentItem: Item {}
        }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.alignment: Qt.AlignTop
            spacing: 2
            Label {
                Layout.fillWidth: true
                text: row.title
                textFormat: Text.PlainText
                color: row.over ? Theme.t3 : Theme.t1
                font.strikeout: row.over
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Flow {
                Layout.fillWidth: true
                visible: parts.count > 0 || row.chat !== null
                spacing: 8
                Repeater {
                    id: parts
                    model: row.item === null ? [] : D.todoParts(row.item)
                    delegate: Label {
                        required property var modelData
                        text: modelData.words
                        textFormat: Text.PlainText
                        color: modelData.ink === "bad" ? Theme.bad : modelData.ink === "accent" ? Theme.accentInk : Theme.t3
                        font.pixelSize: Theme.small
                    }
                }
                AppButton {
                    visible: row.chat !== null
                    height: Theme.px(16)
                    variant: "link"
                    size: "xs"
                    text: row.chat === null ? "" : "Open " + (row.chat.title === null ? "its chat" : "“" + row.chat.title + "”")
                    onClicked: row.openChat(row.chat.threadId)
                }
            }
        }
        Row {
            Layout.alignment: Qt.AlignTop
            spacing: 2
            // Always there for the keys, seen while the row is pointed at, holds the keys or is edited.
            opacity: pointer.hovered || row.draft !== null || start.activeFocus || up.activeFocus || down.activeFocus
                || pencil.activeFocus || bin.activeFocus ? 1 : 0
            Tool { id: start; visible: !row.over; shape: row.state_ === "doing" ? "square" : "play"; tip: row.state_ === "doing" ? "Stop doing" : "Start"
                   onClicked: row.change({ state: row.state_ === "doing" ? "open" : "doing" }) }
            Tool { id: up; shape: "arrow-up"; tip: "Move up"; enabled: !row.first; onClicked: row.move(-1) }
            Tool { id: down; shape: "arrow-down"; tip: "Move down"; enabled: !row.last; onClicked: row.move(1) }
            Tool {
                id: pencil
                shape: "pencil"
                tip: "Edit"
                words: row.draft !== null ? Theme.t1 : Theme.t3
                onClicked: row.edit(row.draft !== null ? null
                    : { title: row.item.title, notes: row.item.notes, list: row.item.list, due: row.item.due || "", state: row.item.state })
            }
            Tool { id: bin; shape: "trash"; tip: "Remove"; onClicked: row.remove() }
        }
    }
    Loader {
        Layout.fillWidth: true
        Layout.leftMargin: 28
        Layout.bottomMargin: 8
        active: row.draft !== null
        visible: active
        sourceComponent: editor
        onLoaded: item.start()
    }
    Rectangle { visible: !row.last; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }

    Component {
        id: editor
        Rectangle {
            function start() { titleField.forceActiveFocus() }
            implicitHeight: form.implicitHeight + 18
            radius: Theme.radius(6)
            color: Theme.l1
            border.color: Theme.over(Theme.l1, Theme.l2)
            Accessible.role: Accessible.Form
            Accessible.name: "Edit " + row.title
            Keys.onEscapePressed: row.edit(null)
            ColumnLayout {
                id: form
                anchors.fill: parent
                anchors.margins: 9
                spacing: 8
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 4
                    Label { text: "Title"; color: Theme.t3; font.pixelSize: Theme.small }
                    AppField {
                        id: titleField
                        Layout.fillWidth: true
                        text: row.draft !== null ? row.draft.title : ""
                        Accessible.name: "Title"
                        onTextEdited: row.type({ title: text })
                        onAccepted: row.save()
                    }
                }
                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 4
                    Label { text: "Notes"; color: Theme.t3; font.pixelSize: Theme.small }
                    AppArea {
                        Layout.fillWidth: true
                        Layout.minimumHeight: 64
                        text: row.draft !== null ? row.draft.notes : ""
                        Accessible.name: "Notes"
                        onTextChanged: if (row.draft !== null && text !== row.draft.notes) row.type({ notes: text })
                    }
                }
                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 4
                        Label { text: "List"; color: Theme.t3; font.pixelSize: Theme.small }
                        AppField {
                            Layout.fillWidth: true
                            text: row.draft !== null ? row.draft.list : ""
                            Accessible.name: "List"
                            onTextEdited: row.type({ list: text })
                            onAccepted: row.save()
                        }
                    }
                    ColumnLayout {
                        spacing: 4
                        Label { text: "Due"; color: Theme.t3; font.pixelSize: Theme.small }
                        AppField {
                            Layout.preferredWidth: 141
                            placeholderText: "YYYY-MM-DD"
                            text: row.draft !== null ? row.draft.due : ""
                            Accessible.name: "Due"
                            onTextEdited: row.type({ due: text })
                            onAccepted: row.save()
                        }
                    }
                }
                AppChoices {
                    Accessible.name: "Where it stands"
                    tall: 28
                    choices: [{ id: "open", label: "To do" }, { id: "doing", label: "Doing" }, { id: "done", label: "Done" }, { id: "dropped", label: "Dropped" }]
                    current: row.draft === null ? "" : row.draft.state
                    onPicked: (id) => row.type({ state: id })
                }
                Label {
                    visible: row.gone
                    Layout.fillWidth: true
                    text: "This item was removed meanwhile."
                    color: Theme.warn
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                }
                Label {
                    visible: row.problem !== ""
                    Layout.fillWidth: true
                    text: row.problem
                    color: Theme.bad
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                    Accessible.role: Accessible.AlertMessage
                }
                RowLayout {
                    spacing: 8
                    AppButton { size: "sm"; text: row.gone ? "Add it again" : row.saving ? "Saving…" : "Save"; enabled: !row.saving && row.draft !== null && row.draft.title.trim() !== "" && D.dueOk(row.draft.due); onClicked: row.save() }
                    AppButton { size: "sm"; variant: "ghost"; text: "Cancel"; onClicked: row.edit(null) }
                }
            }
        }
    }
}
