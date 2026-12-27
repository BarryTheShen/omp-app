import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "tables.mjs" as Tables

// One of omp's settings that is a table (`tables.mjs`), a row each: its name, its value and a cross that takes it out (the
// web's `TableControl.tsx`). The rows are typed one by one and saved together. In a narrow page a row is a box, its value
// under its name.
Column {
    id: control
    objectName: "setting-rows"
    required property string label
    required property var table
    required property var value
    /** The rows typed since they were saved; none: they are the value's. */
    property var typed: null
    /** What keeps the rows from being saved. */
    property string wrong: ""
    /** The rows on their way to the file. */
    property var sent: null
    readonly property bool changed: typed !== null
    /** 32rem, as the web's row turns. */
    readonly property bool narrow: width < 512 * Theme.rem
    signal save(var value)

    readonly property var rows: typed !== null ? typed : Tables.rowsOf(table, value) ?? []
    function change(next) {
        typed = next
        wrong = ""
    }
    /** What is typed in a field: the fields stand by their place, and one typed in is not made anew. */
    function set(at, part) { change(Tables.changed(rows, at, part)) }
    function cancel() { change(null) }
    /** The last write is in the file: rows typed since stay as typed. */
    function saved() {
        if (typed !== null && sent === typed) cancel()
        sent = null
    }
    function submit() {
        const next = Tables.tableValue(table, rows)
        if (next.wrong !== undefined) {
            wrong = next.wrong
            return
        }
        // Not saved, they stay as typed, with Save beside them.
        sent = typed
        save(next.value)
    }

    spacing: 8
    opacity: enabled ? 1 : 0.5
    Accessible.role: Accessible.Grouping
    Accessible.name: label
    Keys.onEscapePressed: (event) => {
        if (changed) cancel()
        else event.accepted = false
    }

    // A name's column to its value's as 2 to 3, with 28 px for the cross.
    readonly property real nameWidth: Math.floor((width - 28 - 16) * 2 / 5)
    Row {
        visible: control.rows.length > 0 && !control.narrow
        spacing: 8
        Label { width: control.nameWidth; text: control.table.name; color: Theme.t3; font.pixelSize: Theme.small; elide: Text.ElideRight }
        Label { text: control.table.says; color: Theme.t3; font.pixelSize: Theme.small }
    }
    Repeater {
        model: control.rows.length
        delegate: Rectangle {
            id: entryRow
            required property int index
            readonly property var entry: control.rows[index] ?? { name: "", text: "" }
            readonly property int inner: control.narrow ? 9 : 0
            width: control.width
            implicitHeight: (control.narrow ? nameField.height + 8 + says.height : Math.max(nameField.height, says.height)) + 2 * inner
            color: "transparent"
            radius: Theme.radius(10)
            border.width: control.narrow ? 1 : 0
            border.color: Theme.l1
            Field {
                id: nameField
                x: entryRow.inner
                y: entryRow.inner
                width: control.narrow ? entryRow.width - 2 * entryRow.inner - 32 : control.nameWidth
                shown: entryRow.entry.name
                placeholderText: control.table.name + ", e.g. " + control.table.nameLike
                Accessible.name: control.table.name + ", row " + (entryRow.index + 1)
                onTextEdited: control.set(entryRow.index, { name: text })
            }
            Loader {
                id: says
                x: control.narrow ? entryRow.inner : control.nameWidth + 8
                y: entryRow.inner + (control.narrow ? nameField.height + 8 : 0)
                width: control.narrow ? entryRow.width - 2 * entryRow.inner : entryRow.width - control.nameWidth - 8 - 36
                sourceComponent: control.table.choices !== undefined ? choiceValue : control.table.takes === "lines" ? linesValue : textValue
            }
            readonly property string saysName: control.table.says + ", row " + (index + 1)
            Component {
                id: choiceValue
                AppSelect {
                    model: control.table.choices
                    textRole: "label"
                    currentIndex: control.table.choices.findIndex((each) => each.value === entryRow.entry.text)
                    Accessible.name: entryRow.saysName
                    onActivated: (at) => control.set(entryRow.index, { text: control.table.choices[at].value })
                }
            }
            Component {
                id: linesValue
                TextArea {
                    readonly property string shown: entryRow.entry.text
                    onShownChanged: if (text !== shown) text = shown
                    Component.onCompleted: text = shown
                    onTextChanged: if (text !== shown) control.set(entryRow.index, { text: text })
                    placeholderText: control.table.like ?? ""
                    placeholderTextColor: Theme.t3
                    color: Theme.t1
                    font.family: Theme.mono
                    font.pixelSize: Theme.small
                    wrapMode: TextEdit.Wrap
                    leftPadding: 11
                    rightPadding: 11
                    topPadding: 5
                    bottomPadding: 5
                    Accessible.name: entryRow.saysName
                    background: Rectangle { implicitHeight: 28; radius: Theme.radius(8); color: "transparent"; border.color: Theme.l3 }
                }
            }
            Component {
                id: textValue
                Field {
                    shown: entryRow.entry.text
                    placeholderText: control.table.like ?? ""
                    inputMethodHints: control.table.takes === "number" ? Qt.ImhDigitsOnly : Qt.ImhNoPredictiveText
                    Accessible.name: entryRow.saysName
                    onTextEdited: control.set(entryRow.index, { text: text })
                }
            }
            AppButton {
                x: entryRow.width - entryRow.inner - width
                y: entryRow.inner + 2
                size: "xs"
                variant: "ghost"
                implicitWidth: 24
                shape: "x"
                Accessible.name: "Take " + (entryRow.entry.name.trim() === "" ? "row " + (entryRow.index + 1) : entryRow.entry.name) + " out"
                onClicked: control.change(Tables.changed(control.rows, entryRow.index, null))
            }
        }
    }
    Row {
        spacing: 8
        AppButton {
            size: "xs"
            variant: "outline"
            shape: "plus"
            text: "Add"
            onClicked: control.change(control.rows.concat([Tables.newRow(control.table)]))
        }
        AppButton { visible: control.changed; size: "xs"; text: "Save"; onClicked: control.submit() }
        AppButton { visible: control.changed; size: "xs"; variant: "ghost"; text: "Cancel"; onClicked: control.cancel() }
    }
    Label {
        visible: control.wrong !== ""
        width: parent.width
        text: control.wrong
        textFormat: Text.PlainText
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }

    component Field: AppField {
        id: fieldLook
        /** What it shows until something else is typed. */
        property string shown: ""
        onShownChanged: if (text !== shown) text = shown
        implicitHeight: 28
        font.family: Theme.mono
        font.pixelSize: Theme.small
        inputMethodHints: Qt.ImhNoPredictiveText
        background: FieldFace { keyed: fieldLook.activeFocus; color: "transparent" }
    }
}
