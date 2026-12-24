import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// What a graph says at the pointer, as the web's (`ChartTooltipContent`): a small card with the time and a line for each
// value, its name at the left and its figure at the right. Placed by the graph.
ToolTip {
    id: tip
    property string heading: ""
    /** `[{ name, figure }]`; `nameInk` and `figureInk` are their colours. */
    property var lines: []
    property color nameInk: Theme.t2
    property color figureInk: Theme.t1
    delay: 0
    horizontalPadding: 10
    verticalPadding: 6
    contentItem: ColumnLayout {
        spacing: 6
        Label { Layout.minimumWidth: 108; text: tip.heading; color: Theme.t1; font.pixelSize: Theme.small; font.weight: Font.Medium }
        Repeater {
            model: tip.lines
            delegate: RowLayout {
                required property var modelData
                Layout.fillWidth: true
                spacing: 12
                Label { Layout.fillWidth: true; text: modelData.name; textFormat: Text.PlainText; color: tip.nameInk; font.pixelSize: Theme.small }
                Label { text: modelData.figure; textFormat: Text.PlainText; color: tip.figureInk; font.pixelSize: Theme.small; font.features: ({ "tnum": 1 }) }
            }
        }
    }
    background: Rectangle { radius: Theme.radius(8); color: Theme.panel; border.color: Theme.l2 }
}
