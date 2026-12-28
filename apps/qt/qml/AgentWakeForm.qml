import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "agents.mjs" as A

// The form of one thing that wakes an agent: a new one, or one that is there (the web's `WakeForm` in `standing/Wakes.tsx`).
Rectangle {
    id: form
    required property var agent
    required property string kind
    /** The one it changes; null for a new one. */
    property var wake: null
    /** What stands in its fields as it opens (`A.wakeTyped`). */
    required property var typed
    /** The reader's time zone. */
    property string zone: ""
    property string problem: ""
    /** What stands in its fields now. */
    signal typedOn(var typed)
    signal cancelled()
    /** It is well filled in: the wake it makes, and what was typed. */
    signal saved(var next, var typed)

    readonly property string wakeZone: wake === null ? zone : wake.zone ?? zone
    readonly property var time: typed.at.split(":").map(Number)
    function type(part) {
        typed = Object.assign({}, typed, part)
        typedOn(typed)
    }
    function save() {
        const made = A.wakeOf(kind, typed, agent.wakes, wake, zone, Date.now())
        problem = made.refused ?? ""
        if (made.wake !== undefined) saved(made.wake, typed)
    }

    implicitHeight: parts.implicitHeight + 26
    radius: Theme.radius(8)
    color: "transparent"
    border.color: Theme.l2
    Accessible.role: Accessible.Grouping
    Accessible.name: A.wakeKind(kind).label

    ColumnLayout {
        id: parts
        x: 13
        y: 13
        width: parent.width - 26
        spacing: 12
        Label { text: A.wakeKind(form.kind).label; color: Theme.t1; font.pixelSize: Theme.px(13); font.weight: Font.Medium }

        Flow {
            visible: form.kind === "time"
            Layout.fillWidth: true
            spacing: 4
            Accessible.role: Accessible.Grouping
            Accessible.name: "Days"
            Repeater {
                model: A.WEEK
                delegate: AppToggle {
                    required property var modelData
                    implicitHeight: 28
                    leftPadding: 10
                    rightPadding: 10
                    text: modelData.name
                    picked: form.typed.days.includes(modelData.day)
                    onClicked: form.type({ days: picked ? form.typed.days.filter((day) => day !== modelData.day) : form.typed.days.concat([modelData.day]) })
                }
            }
        }
        TimeOfDay {
            visible: form.kind === "time"
            hour: form.time[0]
            minute: form.time[1]
            onPicked: (hour, minute) => form.type({ at: String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0") })
            Label {
                Layout.alignment: Qt.AlignHCenter
                text: A.clockWords(form.typed.at) + (form.wakeZone === form.zone ? "" : ", " + form.wakeZone)
                textFormat: Text.PlainText
                color: Theme.t2
                font.pixelSize: Theme.small
            }
        }

        NamedField {
            visible: form.kind === "issue"
            label: "Repository"
            Plain { Accessible.name: "Repository"; placeholderText: "owner/name"; text: form.typed.repo; onTextEdited: form.type({ repo: text }) }
        }
        NamedField {
            visible: form.kind === "issue"
            label: "Whose issues"
            hint: A.WAKE_HINTS.by
            Plain { Accessible.name: "Whose issues"; text: form.typed.by; onTextEdited: form.type({ by: text }) }
        }
        NamedField {
            visible: form.kind === "issue"
            label: "Only with this label (may stay empty)"
            Plain { Accessible.name: "Only with this label (may stay empty)"; maximumLength: 50; text: form.typed.label; onTextEdited: form.type({ label: text }) }
        }

        NamedField {
            visible: form.kind === "program"
            label: "The program's name"
            hint: A.WAKE_HINTS.program
            Plain { Accessible.name: "The program's name"; maximumLength: 32; text: form.typed.name; onTextEdited: form.type({ name: text }) }
            Rectangle {
                Layout.fillWidth: true
                implicitHeight: command.implicitHeight + 12
                radius: Theme.radius(6)
                color: Theme.l1
                TextEdit {
                    id: command
                    x: 8
                    y: 6
                    width: parent.width - 16
                    readOnly: true
                    selectByMouse: true
                    Accessible.name: "The command"
                    text: A.wakeCommand(form.agent.id, form.typed.name)
                    textFormat: TextEdit.PlainText
                    wrapMode: TextEdit.WrapAnywhere
                    color: Theme.t2
                    selectionColor: Theme.accentFill
                    selectedTextColor: "#ffffff"
                    font.family: Theme.mono
                    font.pixelSize: Theme.small
                }
            }
        }

        Label {
            Layout.fillWidth: true
            visible: form.kind === "chat"
            text: A.WAKE_HINTS.chat
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }

        NamedField {
            label: A.WAKE_TEXT_LABELS[form.kind]
            AppArea {
                Layout.fillWidth: true
                Layout.minimumHeight: 3 * Theme.px(20) + 18
                most: A.WAKE_TEXT_MAX
                Accessible.name: A.WAKE_TEXT_LABELS[form.kind]
                Component.onCompleted: text = form.typed.text
                onTextChanged: if (text !== form.typed.text) form.type({ text: text })
            }
        }
        Problem { Layout.fillWidth: true; text: form.problem }
        Row {
            spacing: 8
            AppButton { id: saves; text: form.wake === null ? "Add" : "Save"; onClicked: form.save() }
            AppButton { variant: "ghost"; text: "Cancel"; onClicked: form.cancelled() }
        }
    }
    component Plain: AppField {
        Layout.fillWidth: true
        inputMethodHints: Qt.ImhNoPredictiveText | Qt.ImhNoAutoUppercase
        enters: saves
    }
}
