import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "settings.mjs" as S
import "tables.mjs" as Tables

// One of omp's settings on the Settings page, as the web page's row (`SettingsPage.tsx` SettingRow, `SettingControl.tsx`):
// its name (a dot when this scope's file changes it, "Changed from default: …" on hover), its description, omp's
// warning, the variable that sets it, and its control by its type; Reset takes it out of this scope's file. A write
// goes out with `write(key, value)` (the value's JSON, or "unset"); `problem` is what the last one of this row met,
// given by the page.
Item {
    id: row
    required property var def
    required property var entries
    // The scope's file, "global" or "project" (not `layer`: every Item has one).
    required property string fileLayer
    property string problem: ""
    /** Its last write is in the file. */
    property bool saved: false
    onSavedChanged: if (saved) wrote()
    signal write(string key, string value)
    signal wrote()
    signal reset()

    /**
     * What a field that is typed in shows: what is typed, else the value in force (`current`; `was`: the one it showed). The
     * typed gives way only once it is saved, or is taken out by Esc or Reset: a value refused by the server, or changed by
     * another device meanwhile, took a long list with it.
     */
    component Typed: QtObject {
        id: typed
        required property var place
        required property var field
        required property string current
        property string was: ""
        property var sent: null
        onCurrentChanged: {
            if (field.text === was) field.text = current
            was = current
        }
        function revert() { field.text = current }
        function save(value) { sent = field.text; place.save(value) }
        function unset() { sent = field.text; place.unset() }
        readonly property Connections heard: Connections {
            target: typed.place
            function onWrote() {
                if (typed.sent === typed.field.text) typed.revert()
                typed.sent = null
            }
            function onReset() { typed.revert() }
        }
    }

    readonly property var entry: entries[def.key]
    readonly property var value: S.inForce(def, entries)
    readonly property bool changed: S.changedHere(entry, fileLayer)
    // A variable the setting declares wins over every file while it is set: the row says so and cannot be edited.
    readonly property string variable: entry !== undefined && entry.source === "env" ? (entry.overriddenBy || "a variable") : ""
    readonly property string control: S.controlOf(def, value)
    readonly property bool wide: control === "lines" || control === "json" || control === "members" || control === "table"

    function save(value) {
        write(def.key, JSON.stringify({ secret: false, value: value }))
    }
    function unset() {
        write(def.key, "unset")
    }

    /** The last of its section: no line under it. */
    property bool last: false
    /** Among a search's finds, where one that only omp's terminal reads says so. */
    property bool found: false
    /** Less than 32rem wide: the words run under the name and the control, and what needs more room goes under them. */
    readonly property bool narrow: width < 512 * Theme.rem
    readonly property bool under: narrow && S.roomy(def)
    // `py-3`, a line of l1 under it.
    implicitHeight: body.implicitHeight + (last ? 24 : 25)
    Accessible.role: Accessible.Grouping
    Accessible.name: def.label

    Rectangle {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: 1
        visible: !row.last
        color: Theme.l1
    }

    // Placed to the part of a pixel, as the web's lines are: a layout rounds each up, and 40 rows came out 30 px longer.
    Column {
        id: body
        y: 12
        width: parent.width
        spacing: 8

        Item {
            width: parent.width
            height: row.under ? words.height + (side.height > 0 ? 8 + side.height : 0) : Math.max(words.height, side.height)
            Column {
                id: words
                readonly property real beside: parent.width - (side.width > 0 && !row.under ? side.width + 16 : 0)
                width: row.narrow ? parent.width : beside
                // 54 of the face's "0" a line at most.
                readonly property real most: Math.min(width, Math.ceil(zeroWidth.advanceWidth * 54))
                TextMetrics { id: zeroWidth; font.family: Theme.sans; font.pixelSize: Theme.small; text: "0" }
                Item {
                    width: words.beside
                    height: Math.max(title.height, row.narrow && !row.under ? side.height : 0)
                    Label {
                        id: title
                        anchors.verticalCenter: parent.verticalCenter
                        width: Math.min(implicitWidth, parent.width - 12)
                        height: Math.max(1, lineCount) * Theme.body * 1.4
                        wrapMode: Text.Wrap
                        text: row.def.label
                        color: Theme.t1
                        font.pixelSize: Theme.body
                    }
                    Rectangle {
                        visible: row.changed
                        anchors.left: title.right
                        anchors.leftMargin: 6
                        anchors.verticalCenter: title.verticalCenter
                        width: 6
                        height: 6
                        radius: 3
                        color: Theme.accentInk
                        Accessible.role: Accessible.Graphic
                        Accessible.name: "Changed from default: " + S.valueText(row.def, row.def.default)
                        HoverHandler { id: dotHover }
                        ToolTip.visible: dotHover.hovered
                        ToolTip.delay: Theme.tipDelay
                        ToolTip.text: Accessible.name
                    }
                }
                // The leading relaxed (1.625), "Terminal only." in t2, and what omp has between backticks as code.
                Label {
                    readonly property var parts: S.codeParts(row.def.description)
                    readonly property bool coded: parts.some((part) => part.code)
                    readonly property string said: (row.found && row.def.terminalOnly === true ? '<font color="' + Theme.t2 + '">Terminal only. </font>' : "")
                        + S.partsHtml(parts, Theme.mono, Theme.t2, Theme.over(Theme.pop, Theme.l1))
                    width: words.most
                    // Rich text sets its lines 2 px lower.
                    topPadding: coded ? 0 : 2
                    bottomPadding: coded ? 2 : 0
                    height: coded ? implicitHeight : 2 + lineCount * lineHeight
                    textFormat: coded ? Text.RichText : Text.StyledText
                    text: coded ? '<p style="margin:0; line-height:' + lineHeight + 'px;">' + said + "</p>" : said
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    lineHeight: Theme.small * 1.625
                    wrapMode: Text.Wrap
                }
                RowLayout {
                    visible: row.def.warning !== undefined
                    width: words.most
                    spacing: 4
                    Icon { Layout.topMargin: 4; shape: "triangle-exclamation-point"; size: 14; color: Theme.warn }
                    Label {
                        Layout.topMargin: 4
                        Layout.fillWidth: true
                        text: row.def.warning || ""
                        color: Theme.warn
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                }
                Label {
                    visible: row.variable !== ""
                    width: words.most
                    topPadding: 4
                    text: "$" + row.variable + " sets it while that variable is set."
                    color: Theme.t2
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                }
                Label {
                    visible: row.problem !== ""
                    width: parent.width
                    topPadding: 4
                    text: row.problem
                    color: Theme.bad
                    font.pixelSize: Theme.small
                    wrapMode: Text.Wrap
                    Accessible.role: Accessible.AlertMessage
                }
            }
            Row {
                id: side
                x: row.under ? 0 : parent.width - width
                y: row.under ? words.height + 8 : 0
                spacing: row.narrow ? 8 : 16
                Loader {
                    active: !row.wide
                    sourceComponent: controlFor(row.control)
                }
                Plain {
                    id: resets
                    visible: row.changed && row.variable === ""
                    text: "Reset"
                    Accessible.name: "Reset " + row.def.label
                    onClicked: {
                        row.reset()
                        row.unset()
                    }
                }
            }
        }
        Loader {
            width: parent.width
            // Hidden, it takes no room: an empty one still had the column's 8 px over it.
            visible: row.wide
            active: row.wide
            sourceComponent: controlFor(row.control)
        }
    }

    function controlFor(kind) {
        switch (kind) {
        case "secret": return secretControl
        case "switch": return switchControl
        case "choice": return S.segmented(S.choicesOf(def)) ? segmentControl : menuControl
        case "number":
        case "text": return textControl
        case "members": return membersControl
        case "lines": return linesControl
        case "table": return tableControl
        default: return jsonControl
        }
    }

    Component {
        id: switchControl
        AppSwitch {
            id: valueSwitch
            on: S.switchedOn(row.value)
            Connections {
                target: row
                function onProblemChanged() { if (row.problem !== "") valueSwitch.follow() }
            }
            enabled: row.variable === ""
            Accessible.name: row.def.label
            onToggled: row.save(S.switchValue(row.def, checked))
        }
    }

    Component {
        id: segmentControl
        // A few short choices as the web's segmented switch: one bordered strip, the picked one filled.
        Rectangle {
            implicitWidth: segments.implicitWidth + 6
            implicitHeight: segments.implicitHeight + 6
            radius: Theme.radius(8)
            color: "transparent"
            border.color: Theme.l2
            Accessible.role: Accessible.Grouping
            Accessible.name: row.def.label
            Row {
                id: segments
                anchors.centerIn: parent
                spacing: 2
                Repeater {
                    model: S.choicesOf(row.def)
                    delegate: Segment {
                        required property var modelData
                        text: modelData.label
                        picked: S.choiceNow(row.def, row.value) === modelData.value
                        enabled: row.variable === ""
                        onClicked: {
                            const chosen = S.choiceWrite(row.def, modelData.value, row.value)
                            if (chosen.same !== true) row.save(chosen.value)
                        }
                    }
                }
            }
        }
    }

    Component {
        id: menuControl
        Picker {
            readonly property var choices: S.choicesOf(row.def)
            enabled: row.variable === ""
            model: choices.map((choice) => choice.label)
            readonly property string now: S.choiceNow(row.def, row.value)
            currentIndex: choices.findIndex((choice) => choice.value === now)
            // A value of none of the choices is shown as it is.
            displayText: currentIndex >= 0 ? currentText : now === "" ? "Not set" : now
            told: now !== ""
            Accessible.name: row.def.label
            onActivated: (index) => {
                const picked = S.choiceWrite(row.def, choices[index].value, row.value)
                if (picked.same !== true) row.save(picked.value)
            }
        }
    }

    Component {
        id: textControl
        ColumnLayout {
            spacing: 4
            Field {
                id: field
                readonly property string current: S.fieldText(row.value)
                property string wrong: ""
                implicitWidth: row.control === "number" ? 112 : row.under ? row.width - (resets.visible ? resets.width + 8 : 0) : 256
                horizontalAlignment: row.control === "number" ? Text.AlignRight : Text.AlignLeft
                Typed { id: typedText; place: row; field: field; current: field.current }
                enabled: row.variable === ""
                placeholderText: row.def.default === undefined ? "Not set" : String(row.def.default)
                placeholderTextColor: Theme.t3
                color: Theme.t1
                Accessible.name: row.def.label
                onTextChanged: wrong = ""
                function commit() {
                    const said = S.textWrite(text, current, row.control === "number")
                    if (said.wrong !== undefined) wrong = said.wrong
                    else if (said.unset === true) typedText.unset()
                    else if (said.same !== true) typedText.save(said.value)
                }
                onAccepted: commit()
                onActiveFocusChanged: if (!activeFocus) commit()
                Keys.onEscapePressed: (event) => {
                    if (text === current) { event.accepted = false; return }
                    typedText.revert()
                }
            }
            Label {
                visible: field.wrong !== ""
                Layout.alignment: Qt.AlignRight
                text: field.wrong
                color: Theme.bad
                font.pixelSize: Theme.small
            }
        }
    }

    Component {
        id: secretControl
        RowLayout {
            id: secret
            property bool editing: false
            /** The key is on its way: its field closes once it is saved. */
            property bool saving: false
            function stop() {
                draft.text = ""
                editing = false
                saving = false
            }
            Connections {
                target: row
                function onWrote() { if (secret.saving) secret.stop() }
                function onProblemChanged() { if (row.problem !== "") secret.saving = false }
            }
            readonly property bool isSet: row.entry !== undefined && row.entry.secret === true && row.entry.isSet === true
            spacing: 6
            Label {
                visible: !secret.editing
                text: secret.isSet ? "Set" : "Not set"
                color: Theme.t3
                font.pixelSize: Theme.small
            }
            Plain {
                outlined: true
                visible: !secret.editing
                text: secret.isSet ? "Replace" : "Set"
                enabled: row.variable === ""
                Accessible.name: text + " " + row.def.label
                onClicked: { secret.editing = true; draft.forceActiveFocus() }
            }
            Field {
                id: draft
                visible: secret.editing
                implicitWidth: 224
                echoMode: TextInput.Password
                readOnly: secret.saving
                color: Theme.t1
                Accessible.name: row.def.label
                onAccepted: save.clicked()
                Keys.onEscapePressed: cancel.clicked()
            }
            Plain {
                filled: true
                id: save
                visible: secret.editing
                text: secret.saving ? "Saving…" : "Save"
                enabled: draft.text !== "" && !secret.saving
                onClicked: {
                    if (!enabled) return
                    secret.saving = true
                    row.write(row.def.key, JSON.stringify({ secret: true, action: "set", value: draft.text }))
                }
            }
            Plain {
                id: cancel
                visible: secret.editing
                text: "Cancel"
                onClicked: secret.stop()
            }
        }
    }

    Component {
        id: membersControl
        ColumnLayout {
            id: members
            spacing: 8
            readonly property var entries: S.memberRows(row.def, row.value)
            readonly property int chosen: entries.filter((entry) => entry.on).length
            property bool all: false
            /** More entries than a dozen that are not chosen wait behind a button: fifty places for a picture filled a page. */
            readonly property bool folded: row.def.ordered === true && !all && entries.length - chosen > 12
            GridLayout {
                Layout.fillWidth: true
                columns: 2
                uniformCellWidths: true
                columnSpacing: 4
                rowSpacing: 4
                Accessible.role: Accessible.List
                Accessible.name: row.def.label
                Repeater {
                    model: members.folded ? members.entries.slice(0, members.chosen) : members.entries
                    delegate: RowLayout {
                        required property var modelData
                        required property int index
                        Layout.fillWidth: true
                        spacing: 8
                        AppCheck {
                            implicitWidth: 16
                            implicitHeight: 18
                            checked: modelData.on
                            enabled: row.variable === ""
                            Accessible.name: modelData.label
                            onToggled: row.save(S.toggled(row.value, modelData.value, checked))
                        }
                        Label {
                            Layout.fillWidth: true
                            text: modelData.label
                            elide: Text.ElideRight
                            color: modelData.on ? Theme.t1 : Theme.t3
                            font.pixelSize: Theme.body
                        }
                        AppButton {
                            size: "xs"
                            variant: "ghost"
                            implicitWidth: 24
                            Layout.rightMargin: -8
                            visible: row.def.ordered === true && modelData.on
                            shape: "arrow-up"
                            enabled: row.variable === "" && index > 0
                            Accessible.name: "Move " + modelData.label + " up"
                            onClicked: row.save(S.moved(row.value, index, -1))
                        }
                        AppButton {
                            size: "xs"
                            variant: "ghost"
                            implicitWidth: 24
                            visible: row.def.ordered === true && modelData.on
                            shape: "arrow-down"
                            enabled: row.variable === "" && index < (Array.isArray(row.value) ? row.value.length : 0) - 1
                            Accessible.name: "Move " + modelData.label + " down"
                            onClicked: row.save(S.moved(row.value, index, 1))
                        }
                    }
                }
            }
            AppButton {
                visible: members.folded
                size: "sm"
                variant: "outline"
                text: "Show " + (members.entries.length - members.chosen) + " more"
                onClicked: members.all = true
            }
        }
    }

    Component {
        id: linesControl
        TextArea {
            id: lines
            readonly property string current: S.linesText(row.value)
            Typed { id: typedLines; place: row; field: lines; current: lines.current }
            enabled: row.variable === ""
            placeholderText: "One per line"
            placeholderTextColor: Theme.t3
            color: Theme.t1
            font.family: Theme.mono
            font.pixelSize: Theme.body
            wrapMode: TextEdit.NoWrap
            Accessible.name: row.def.label
            // The web's Textarea: at least 64 px tall (`min-h-16`), 10 × 8 px inside.
            leftPadding: 11
            rightPadding: 11
            topPadding: 9
            bottomPadding: 9
            background: Rectangle { implicitHeight: 64; radius: Theme.radius(8); color: "transparent"; border.color: Theme.l3 }
            onActiveFocusChanged: {
                if (activeFocus) return
                const said = S.linesOf(text)
                if (said.join("\n") !== current) typedLines.save(said)
            }
            Keys.onEscapePressed: (event) => {
                if (text === current) { event.accepted = false; return }
                typedLines.revert()
            }
        }
    }

    Component {
        id: tableControl
        TableControl {
            label: row.def.label
            table: Tables.tableOf(row.def.key)
            value: row.value
            enabled: row.variable === ""
            onSave: (value) => row.save(value)
            Connections {
                target: row
                function onWrote() { table.saved() }
                function onReset() { table.cancel() }
            }
            id: table
        }
    }

    Component {
        id: jsonControl
        ColumnLayout {
            spacing: 4
            TextArea {
                id: json
                readonly property string current: S.jsonText(row.value)
                property string wrong: ""
                Layout.fillWidth: true
                Typed { id: typedJson; place: row; field: json; current: json.current }
                enabled: row.variable === ""
                placeholderText: row.def.type === "array" ? "[]" : "{}"
                placeholderTextColor: Theme.t3
                color: Theme.t1
                font.family: Theme.mono
                font.pixelSize: Theme.body
                wrapMode: TextEdit.NoWrap
                Accessible.name: row.def.label
                leftPadding: 11
                rightPadding: 11
                topPadding: 9
                bottomPadding: 9
                background: Rectangle { implicitHeight: 64; radius: Theme.radius(8); color: "transparent"; border.color: json.wrong !== "" ? Theme.bad : Theme.l3 }
                onTextChanged: wrong = ""
                onActiveFocusChanged: {
                    if (activeFocus) return
                    const said = S.jsonWrite(row.def, text, current)
                    if (said.wrong !== undefined) wrong = said.wrong
                    else if (said.unset === true) typedJson.unset()
                    else if (said.same !== true) typedJson.save(said.value)
                }
                Keys.onEscapePressed: (event) => {
                    if (text === current) { event.accepted = false; return }
                    typedJson.revert()
                }
            }
            Label {
                visible: json.wrong !== ""
                text: json.wrong
                color: Theme.bad
                font.pixelSize: Theme.small
                Accessible.role: Accessible.AlertMessage
            }
        }
    }

    /** A text field on the sheet's own surface (`dark:bg-transparent`). */
    component Field: AppField {
        id: fieldLook
        background: FieldFace { keyed: fieldLook.activeFocus; color: "transparent" }
    }
    /** A small button: words alone until hovered, outlined, filled with the accent, or in the bad colour. */
    component Plain: AppButton {
        property bool outlined: false
        property bool filled: false
        property bool danger: false
        size: "sm"
        variant: danger ? "destructive" : filled ? "default" : outlined ? "outline" : "ghost"
    }
    /** One choice of a segmented switch: the picked one on a fill, the others faint until hovered. */
    component Segment: Button {
        id: segment
        property bool picked: false
        implicitHeight: 24
        leftPadding: 8
        rightPadding: 8
        opacity: enabled ? 1 : 0.5
        Accessible.role: Accessible.RadioButton
        Accessible.name: text
        Accessible.checked: picked
        contentItem: Label {
            text: segment.text
            color: segment.picked || segment.hovered ? Theme.t1 : Theme.t3
            font.pixelSize: Theme.small
            font.weight: Font.Medium
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        background: Rectangle {
            radius: Theme.radius(6)
            color: segment.picked ? Theme.l2 : "transparent"
        }
    }
    /** A menu of choices, as the web's `Select` (`AppSelect.qml`). */
    component Picker: AppSelect {}
}
