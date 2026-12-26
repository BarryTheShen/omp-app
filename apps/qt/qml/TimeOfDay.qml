import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// A time of day: the hour on a clock's face, the minutes in quarters as buttons (the web's `TimeOfDay` in
// `chat/WhenPicker.tsx`).
ColumnLayout {
    id: time
    property int hour: 0
    property int minute: 0
    signal picked(int hour, int minute)
    spacing: 8
    HourFace {
        Layout.alignment: Qt.AlignHCenter
        label: "Hour"
        spacing: 8
        value: time.hour
        onChosen: (hour) => time.picked(hour, time.minute)
    }
    Row {
        Layout.alignment: Qt.AlignHCenter
        spacing: 8
        Accessible.role: Accessible.Grouping
        Accessible.name: "Minutes"
        Repeater {
            model: [...new Set([0, 15, 30, 45, time.minute])].sort((a, b) => a - b)
            delegate: AppButton {
                required property int modelData
                size: "sm"
                leftPadding: 10
                rightPadding: 10
                variant: modelData === time.minute ? "secondary" : "ghost"
                Accessible.checked: modelData === time.minute
                text: ":" + String(modelData).padStart(2, "0")
                onClicked: time.picked(time.hour, modelData)
            }
        }
    }
}
