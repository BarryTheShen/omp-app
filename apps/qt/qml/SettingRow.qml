import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "settings.mjs" as S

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
    signal write(string key, string value)

    readonly property var entry: entries[def.key]
    readonly property var value: S.inForce(def, entries)
    readonly property bool changed: S.changedHere(entry, fileLayer)
    // A variable the setting declares wins over every file while it is set: the row says so and cannot be edited.
    readonly property string variable: entry !== undefined && entry.source === "env" ? (entry.overriddenBy || "a variable") : ""
    readonly property string control: S.controlOf(def)
    readonly property bool wide: control === "lines" || control === "json" || control === "members"

    function save(value) {
        write(def.key, JSON.stringify({ secret: false, value: value }))
    }
    function unset() {
        write(def.key, "unset")
    }

    // `py-3`, a line of l1 under it.
    implicitHeight: body.implicitHeight + 24
    Accessible.role: Accessible.Grouping
    Accessible.name: def.label

    Rectangle {
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.bottom: parent.bottom
        height: 1
        color: Theme.l1
    }

    ColumnLayout {
        id: body
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.top: parent.top
        anchors.topMargin: 12
        spacing: 8

        RowLayout {
            Layout.fillWidth: true
            spacing: 16
            ColumnLayout {
                Layout.fillWidth: true
                // Its own cap would be its widest visible child's (the description's 54 characters), and the control
                // then sat right after it mid-row; the web's controls sit at the row's right edge (live test, 2026-12-10).
                Layout.maximumWidth: Number.POSITIVE_INFINITY
                spacing: 2
                RowLayout {
                    spacing: 6
                    Label {
                        Layout.preferredHeight: Theme.px(18)
                        verticalAlignment: Text.AlignVCenter
                        text: row.def.label
                        color: Theme.t1
                        font.pixelSize: Theme.body
                    }
                    Rectangle {
                        id: dot
                        visible: row.changed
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
                // 54 of the face's "0" a line at most, the leading relaxed (1.625), "Terminal only." in t2.
                Label {
                    Layout.fillWidth: true
                    Layout.maximumWidth: zeroWidth.advanceWidth * 54
                    textFormat: Text.StyledText
                    text: (row.def.terminalOnly === true ? '<font color="' + Theme.t2 + '">Terminal only. </font>' : "")
                          + S.escapeHtml(row.def.description)
                    color: Theme.t3
                    font.pixelSize: Theme.small
                    // The web's leading-relaxed: 1.625 × the font size. A proportional lineHeight multiplies the font's
                    // own line spacing instead, and wrapped descriptions read double-spaced (live test, 2026-12-10).
                    lineHeight: Math.round(Theme.small * 1.625)
                    lineHeightMode: Text.FixedHeight
                    wrapMode: Text.Wrap
                    TextMetrics { id: zeroWidth; font.family: Theme.sans; font.pixelSize: Theme.small; text: "0" }
                }
                RowLayout {
                    visible: row.def.warning !== undefined
                    Layout.fillWidth: true
                    Layout.topMargin: 2
                    spacing: 4
                    Icon { shape: "triangle-exclamation-point"; size: 14; color: Theme.warn }
                    Label {
                        Layout.fillWidth: true
                        text: row.def.warning || ""
                        color: Theme.warn
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                }
                Label {
                    visible: row.variable !== ""
                    Layout.fillWidth: true
                    text: "$" + row.variable + " sets it while that variable is set."
                    color: Theme.t2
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
            }
            Loader {
                Layout.alignment: Qt.AlignTop
                active: !row.wide
                sourceComponent: controlFor(row.control)
            }
            Plain {
                Layout.alignment: Qt.AlignTop
                visible: row.changed && row.variable === ""
                text: "Reset"
                Accessible.name: "Reset " + row.def.label
                onClicked: row.unset()
            }
        }
        Loader {
            Layout.fillWidth: true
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
        default: return jsonControl
        }
    }

    Component {
        id: switchControl
        AppSwitch {
            id: valueSwitch
            on: row.value === true
            Connections {
                target: row
                function onProblemChanged() { if (row.problem !== "") valueSwitch.follow() }
            }
            enabled: row.variable === ""
            Accessible.name: row.def.label
            onToggled: row.save(checked)
        }
    }

    Component {
        id: segmentControl
        // A few short choices as the web's segmented switch: one bordered strip, the picked one filled.
        Rectangle {
            implicitWidth: segments.implicitWidth + 4
            implicitHeight: segments.implicitHeight + 4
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
                        picked: S.fieldText(row.value) === modelData.value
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
            currentIndex: choices.findIndex((choice) => choice.value === S.fieldText(row.value))
            displayText: currentIndex < 0 ? "not set" : currentText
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
            spacing: 2
            Field {
                id: field
                readonly property string current: S.fieldText(row.value)
                property string wrong: ""
                implicitWidth: row.control === "number" ? 112 : 256
                horizontalAlignment: row.control === "number" ? Text.AlignRight : Text.AlignLeft
                text: current
                enabled: row.variable === ""
                placeholderText: row.def.default === undefined ? "not set" : String(row.def.default)
                placeholderTextColor: Theme.t3
                color: Theme.t1
                Accessible.name: row.def.label
                onCurrentChanged: { text = current; wrong = "" }
                onTextEdited: wrong = ""
                function commit() {
                    const said = S.textWrite(text, current, row.control === "number")
                    if (said.wrong !== undefined) wrong = said.wrong
                    else if (said.unset === true) row.unset()
                    else if (said.same !== true) row.save(said.value)
                }
                onAccepted: commit()
                onActiveFocusChanged: if (!activeFocus) commit()
                Keys.onEscapePressed: (event) => {
                    if (text === current) { event.accepted = false; return }
                    text = current
                    wrong = ""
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
                color: Theme.t1
                Accessible.name: row.def.label
                onAccepted: save.clicked()
                Keys.onEscapePressed: cancel.clicked()
            }
            Plain {
                filled: true
                id: save
                visible: secret.editing
                text: "Save"
                enabled: draft.text !== ""
                onClicked: {
                    if (draft.text === "") return
                    row.write(row.def.key, JSON.stringify({ secret: true, action: "set", value: draft.text }))
                    draft.text = ""
                    secret.editing = false
                }
            }
            Plain {
                id: cancel
                visible: secret.editing
                text: "Cancel"
                onClicked: { draft.text = ""; secret.editing = false }
            }
        }
    }

    Component {
        id: membersControl
        GridLayout {
            columns: 2
            columnSpacing: 12
            rowSpacing: 2
            Accessible.role: Accessible.List
            Accessible.name: row.def.label
            Repeater {
                model: S.memberRows(row.def, row.value)
                delegate: RowLayout {
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    spacing: 4
                    AppCheck {
                        implicitWidth: 14
                        implicitHeight: 28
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
                    Plain {
                        visible: row.def.ordered === true && modelData.on
                        shape: "arrow-up"
                        enabled: row.variable === "" && index > 0
                        Accessible.name: "Move " + modelData.label + " up"
                        onClicked: row.save(S.moved(row.value, index, -1))
                    }
                    Plain {
                        visible: row.def.ordered === true && modelData.on
                        shape: "arrow-down"
                        enabled: row.variable === "" && index < (Array.isArray(row.value) ? row.value.length : 0) - 1
                        Accessible.name: "Move " + modelData.label + " down"
                        onClicked: row.save(S.moved(row.value, index, 1))
                    }
                }
            }
        }
    }

    Component {
        id: linesControl
        TextArea {
            readonly property string current: S.linesText(row.value)
            text: current
            enabled: row.variable === ""
            placeholderText: "One per line"
            placeholderTextColor: Theme.t3
            color: Theme.t1
            font.family: Theme.mono
            font.pixelSize: Theme.small
            wrapMode: TextEdit.NoWrap
            Accessible.name: row.def.label
            // The web's Textarea: at least 64 px tall (`min-h-16`), 10 × 8 px inside.
            leftPadding: 10
            rightPadding: 10
            topPadding: 8
            bottomPadding: 8
            background: Rectangle { implicitHeight: 64; radius: Theme.radius(6); color: "transparent"; border.color: Theme.l2 }
            onCurrentChanged: text = current
            onActiveFocusChanged: {
                if (activeFocus) return
                const lines = S.linesOf(text)
                if (lines.join("\n") !== current) row.save(lines)
            }
            Keys.onEscapePressed: (event) => {
                if (text === current) { event.accepted = false; return }
                text = current
            }
        }
    }

    Component {
        id: jsonControl
        ColumnLayout {
            spacing: 2
            TextArea {
                id: json
                readonly property string current: S.jsonText(row.value)
                property string wrong: ""
                Layout.fillWidth: true
                text: current
                enabled: row.variable === ""
                placeholderText: row.def.type === "array" ? "[]" : "{}"
                placeholderTextColor: Theme.t3
                color: Theme.t1
                font.family: Theme.mono
                font.pixelSize: Theme.small
                wrapMode: TextEdit.NoWrap
                Accessible.name: row.def.label
                leftPadding: 10
                rightPadding: 10
                topPadding: 8
                bottomPadding: 8
                background: Rectangle { implicitHeight: 64; radius: Theme.radius(6); color: "transparent"; border.color: json.wrong !== "" ? Theme.bad : Theme.l2 }
                onCurrentChanged: { text = current; wrong = "" }
                onTextChanged: if (text !== current) wrong = ""
                onActiveFocusChanged: {
                    if (activeFocus) return
                    const said = S.jsonWrite(row.def, text, current)
                    if (said.wrong !== undefined) wrong = said.wrong
                    else if (said.unset === true) row.unset()
                    else if (said.same !== true) row.save(said.value)
                }
                Keys.onEscapePressed: (event) => {
                    if (text === current) { event.accepted = false; return }
                    text = current
                    wrong = ""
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

    /** A text field as the app's others: no fill, a line that takes the accent while it has the keys. */
    component Field: TextField {
        id: fieldLook
        /** The button Enter presses, as in a form on the web (`AppField.enters`). */
        property var enters: null
        onAccepted: if (enters !== null && enters.enabled) enters.clicked()
        color: Theme.t1
        placeholderTextColor: Theme.t3
        selectByMouse: true
        font.pixelSize: Theme.body
        background: Rectangle {
            implicitHeight: 30
            radius: Theme.radius(6)
            color: "transparent"
            border.color: fieldLook.activeFocus ? Theme.accent : Theme.l3
        }
    }
    /** A button: words alone until hovered, outlined, or filled with the accent; half-faded while it cannot be used. */
    component Plain: Button {
        id: plain
        property bool outlined: false
        property bool filled: false
        // The web's destructive button: the bad colour as a light tint under its readable shade.
        property bool danger: false
        /** An icon instead of words, or before them (`Icon.qml`). */
        property string shape: ""
        implicitHeight: 28
        leftPadding: 10
        rightPadding: 10
        opacity: enabled ? 1 : 0.5
        Accessible.name: text
        contentItem: Row {
            spacing: 6
            readonly property color ink: plain.danger ? Theme.bad : plain.filled ? "#ffffff" : plain.hovered ? Theme.t1 : Theme.t2
            Icon { anchors.verticalCenter: parent.verticalCenter; visible: plain.shape !== ""; shape: plain.shape; size: 14; color: parent.ink }
            Label {
                anchors.verticalCenter: parent.verticalCenter
                visible: plain.text !== ""
                text: plain.text
                color: parent.ink
                font.pixelSize: Theme.small
                font.weight: Font.Medium
            }
        }
        background: Rectangle {
            radius: Theme.radius(6)
            color: plain.danger ? Qt.rgba(Theme.badBase.r, Theme.badBase.g, Theme.badBase.b, plain.hovered || plain.down ? 0.2 : 0.1)
                 : plain.filled ? (plain.down ? Qt.darker(Theme.accentFill, 1.15) : Theme.accentFill) : plain.hovered ? Theme.l1 : "transparent"
            border.color: plain.outlined ? Theme.l3 : "transparent"
        }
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
