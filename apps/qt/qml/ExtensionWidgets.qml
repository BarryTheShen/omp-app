import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "inchat.mjs" as InChat

ColumnLayout {
    id: area
    required property var widgets
    required property string placement
    spacing: 2
    readonly property var shown: InChat.widgetsAt(widgets, placement, "")
    /** Hidden while something takes the box's place (a recording). */
    property bool hidden: false
    // A layout in a layout fills the height by default: these lines take only their own.
    Layout.fillHeight: false
    visible: !hidden && shown.length > 0
    Accessible.name: placement === "aboveEditor" ? "From extensions, above the message box" : "From extensions, below the message box"
    Repeater {
        model: area.shown
        delegate: ColumnLayout {
            required property var modelData
            Layout.fillWidth: true
            spacing: 0
            Repeater {
                model: modelData.lines.slice(0, 10)
                delegate: Label {
                    required property string modelData
                    Layout.fillWidth: true
                    text: modelData
                    color: Theme.t2
                    font.family: Theme.mono
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                }
            }
            Label {
                visible: modelData.lines.length > 10
                text: "… (widget truncated)"
                color: Theme.t3
                font.family: Theme.mono
                font.pixelSize: Theme.px(12)
            }
        }
    }
}
