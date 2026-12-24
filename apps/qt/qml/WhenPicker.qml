import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "dashboard.mjs" as D

// A day and a time for a task, as the web's `WhenPicker.tsx`: the quick times (in an hour, tonight at 11 p.m.,
// tomorrow at 9), the day as a date with ‹ and › (or Up and Down; never before today), the hour on a clock, the minutes in
// quarters, and when it goes in words. The value is local time as the web's picker keeps it ("2026-12-12T09:30", `D.localInput`); each
// change goes out by `picked`.
ColumnLayout {
    id: picker
    property string value: ""
    signal picked(string value)
    spacing: 8

    readonly property var day: D.pickerDay(value)
    readonly property real at: D.fromLocalInput(value) ?? NaN

    Flow {
        Layout.fillWidth: true
        spacing: 4
        Accessible.role: Accessible.Grouping
        Accessible.name: "Quick times"
        Repeater {
            model: D.quickTimes(Date.now())
            delegate: SettingRow.Plain {
                required property var modelData
                outlined: true
                text: modelData.label
                onClicked: picker.picked(D.localInput(modelData.at))
            }
        }
    }
    SettingRow.Field {
        id: day
        Layout.fillWidth: true
        rightPadding: 62
        Accessible.name: "Day"
        text: picker.day.date
        // Half a date is not a day yet: the picker keeps the last one.
        onTextEdited: {
            const value = D.pickerDate(picker.value, text)
            if (value !== null) picker.picked(value)
        }
        onEditingFinished: text = Qt.binding(() => picker.day.date)
        Keys.onUpPressed: picker.step(1)
        Keys.onDownPressed: picker.step(-1)
        Row {
            anchors.right: parent.right
            anchors.rightMargin: 4
            anchors.verticalCenter: parent.verticalCenter
            StepButton {
                shape: "chevron-left"
                Accessible.name: "The day before"
                enabled: !picker.day.today
                onClicked: picker.step(-1)
            }
            StepButton {
                shape: "chevron-right"
                Accessible.name: "The day after"
                onClicked: picker.step(1)
            }
        }
    }
    HourFace {
        Layout.alignment: Qt.AlignHCenter
        label: "Hour"
        spacing: 8
        value: picker.day.hour
        onChosen: (hour) => picker.picked(D.pickerSet(picker.value, { hour }))
    }
    Row {
        spacing: 8
        Accessible.role: Accessible.Grouping
        Accessible.name: "Minutes"
        Repeater {
            model: [...new Set([0, 15, 30, 45, picker.day.minute])].sort((a, b) => a - b)
            delegate: AppButton {
                required property int modelData
                size: "sm"
                leftPadding: 10
                rightPadding: 10
                variant: modelData === picker.day.minute ? "secondary" : "ghost"
                text: ":" + String(modelData).padStart(2, "0")
                onClicked: picker.picked(D.pickerSet(picker.value, { minute: modelData }))
            }
        }
    }
    Label {
        Layout.fillWidth: true
        horizontalAlignment: Text.AlignHCenter
        text: Number.isFinite(picker.at) ? "Goes " + D.timeWords(picker.at) : "Pick a day."
        color: Theme.t2
        font.pixelSize: Theme.small
    }

    function step(days) {
        if (days < 0 && picker.day.today) return
        picker.picked(D.pickerSet(picker.value, { days }))
    }

    component StepButton: AppButton {
        size: "xs"
        variant: "ghost"
        implicitWidth: 26
        leftPadding: 0
        rightPadding: 0
    }
}
