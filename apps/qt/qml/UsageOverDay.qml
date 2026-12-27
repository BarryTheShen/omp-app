import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "dashboard.mjs" as D

// Each usage window's use over the last day, as the web's (`UsageCharts.tsx`, `WindowsOverTheDay`): a line a window, its
// percent at each of the server's readings, the hours under them, what each line is, and where the pointer is, every
// window's percent then.
ColumnLayout {
    id: day
    property var windows: []
    readonly property var span: D.chartSpan(windows)
    /** The time under the pointer; 0 for none. */
    property double pointed: 0
    spacing: 8

    function nameOf(window) { return window.providerId + " · " + window.label }
    function clock(at) { return Qt.formatTime(new Date(at), "hh:mm AP") }

    Canvas {
        id: chart
        readonly property real plotLeft: Theme.px(40)
        readonly property real plotRight: width - 8
        readonly property real plotTop: 8
        readonly property real plotBottom: height - Theme.px(24)
        function xOf(at) { return day.span[1] === day.span[0] ? plotLeft : plotLeft + (at - day.span[0]) / (day.span[1] - day.span[0]) * (plotRight - plotLeft) }
        function yOf(used) { return plotBottom - Math.min(100, Math.max(0, used)) / 100 * (plotBottom - plotTop) }
        Layout.fillWidth: true
        Layout.preferredHeight: 192
        Accessible.role: Accessible.Graphic
        Accessible.name: "Each window's use over the last day: "
            + day.windows.map((window) => window.providerId + " " + window.label + " now " + Math.round(window.readings[window.readings.length - 1][1]) + "%").join(", ")
        onPaint: {
            const ctx = getContext("2d")
            ctx.clearRect(0, 0, width, height)
            ctx.font = `${Theme.small}px "${Theme.sans}"`
            ctx.lineWidth = 1
            ctx.strokeStyle = Theme.l2
            ctx.fillStyle = Theme.t3
            ctx.textAlign = "right"
            ctx.textBaseline = "middle"
            for (const used of [0, 25, 50, 75, 100]) {
                const y = Math.round(yOf(used)) + 0.5
                ctx.beginPath()
                ctx.moveTo(plotLeft, y)
                ctx.lineTo(plotRight, y)
                ctx.stroke()
                ctx.fillText(used + "%", plotLeft - 8, y)
            }
            // As many times under it as fit with room between them.
            const room = ctx.measureText("00:00 AM").width + 40
            const steps = Math.max(1, Math.min(4, Math.floor((plotRight - plotLeft) / room)))
            ctx.textBaseline = "alphabetic"
            for (let i = 0; i <= steps; i++) {
                const at = day.span[0] + (day.span[1] - day.span[0]) * i / steps
                ctx.textAlign = i === 0 ? "left" : i === steps ? "right" : "center"
                ctx.fillText(day.clock(at), xOf(at), height - 4)
            }
            ctx.lineWidth = 2
            ctx.lineJoin = "round"
            day.windows.forEach((window, index) => {
                ctx.strokeStyle = Theme.series(index)
                ctx.beginPath()
                window.readings.forEach((reading, at) => {
                    if (at === 0) ctx.moveTo(xOf(reading[0]), yOf(reading[1]))
                    else ctx.lineTo(xOf(reading[0]), yOf(reading[1]))
                })
                ctx.stroke()
            })
            if (day.pointed === 0) return
            ctx.lineWidth = 1
            ctx.strokeStyle = Theme.l4
            ctx.beginPath()
            ctx.moveTo(xOf(day.pointed), plotTop)
            ctx.lineTo(xOf(day.pointed), plotBottom)
            ctx.stroke()
        }
        Connections {
            target: day
            function onWindowsChanged() { chart.requestPaint() }
            function onPointedChanged() { chart.requestPaint() }
        }
        Connections { target: Theme; function onCChanged() { chart.requestPaint() } }
        MouseArea {
            anchors.fill: parent
            hoverEnabled: true
            acceptedButtons: Qt.NoButton
            onPositionChanged: (mouse) => {
                const inside = mouse.x >= chart.plotLeft && mouse.x <= chart.plotRight && chart.plotRight > chart.plotLeft
                day.pointed = inside ? day.span[0] + (mouse.x - chart.plotLeft) / (chart.plotRight - chart.plotLeft) * (day.span[1] - day.span[0]) : 0
            }
            onExited: day.pointed = 0
        }
        ChartTip {
            visible: day.pointed !== 0
            readonly property real beside: chart.xOf(day.pointed) + 12
            x: beside + width > chart.width ? chart.xOf(day.pointed) - width - 12 : beside
            y: 8
            heading: day.clock(day.pointed)
            lines: day.pointed === 0 ? [] : day.windows.map((window) => ({ name: day.nameOf(window), used: D.usedAt(window, day.pointed) }))
                .filter((line) => line.used !== null)
                .map((line) => ({ name: line.name, figure: Math.round(line.used * 10) / 10 + "%" }))
        }
    }
    Flow {
        Layout.fillWidth: true
        spacing: 16
        Accessible.role: Accessible.List
        Accessible.name: "The windows"
        Repeater {
            model: day.windows
            delegate: Row {
                id: line
                required property var modelData
                required property int index
                spacing: 6
                Rectangle { anchors.verticalCenter: parent.verticalCenter; width: 8; height: 8; radius: Theme.radius(2); color: Theme.series(line.index) }
                Label { text: day.nameOf(line.modelData); color: Theme.t2; font.pixelSize: Theme.small }
            }
        }
    }
}
