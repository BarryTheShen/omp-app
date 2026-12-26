import QtQuick
import QtQuick.Layouts
import app.omp.desktop
import "omp.mjs" as Omp

// The day's 24 hours on a clock (the web's `HourFace`): a.m. on the outer ring, p.m. on the inner. A click picks one; the
// arrows move the highlight, Enter picks it. With `length`, the window from the hour in focus is drawn as an arc.
ColumnLayout {
    id: face
    property string label: ""
    property int value: 0
    property int focusHour: value
    /** Which hours may be picked; the others are greyed. */
    property var allowed: () => true
    property int length: 0
    signal chosen(int hour)
    spacing: 6
    onValueChanged: focusHour = value
    onActiveFocusChanged: if (activeFocus) dial.forceActiveFocus()

    function choose(hour) {
        if (!allowed(hour)) return
        focusHour = hour
        chosen(hour)
    }

    Item {
        id: dial
        implicitWidth: Omp.DIAL.size
        implicitHeight: Omp.DIAL.size
        Layout.alignment: Qt.AlignHCenter
        activeFocusOnTab: true
        Accessible.role: Accessible.Grouping
        Accessible.name: face.label
        Keys.onPressed: (event) => {
            const step = event.key === Qt.Key_Right || event.key === Qt.Key_Down ? 1
                       : event.key === Qt.Key_Left || event.key === Qt.Key_Up ? -1 : 0
            if (step !== 0) {
                const next = Omp.nextHour(face.focusHour, step, face.allowed)
                if (next !== undefined) face.focusHour = next
                event.accepted = true
            } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space) {
                face.choose(face.focusHour)
                event.accepted = true
            }
        }
        Rectangle {
            anchors.fill: parent
            anchors.margins: 2
            radius: width / 2
            color: Theme.l1
        }
        // The window: `length` hours from the one in focus, each an arc on its ring.
        Canvas {
            id: arcs
            visible: face.length > 0
            anchors.fill: parent
            readonly property int from: face.focusHour
            onFromChanged: requestPaint()
            onPaint: {
                const context = getContext("2d")
                context.reset()
                context.lineWidth = Omp.DIAL.button
                context.lineCap = "round"
                context.strokeStyle = Qt.rgba(Theme.accent.r, Theme.accent.g, Theme.accent.b, 0.5)
                for (let k = 0; k < face.length; k += 1) {
                    const hour = (from + k) % 24
                    const radius = hour < 12 ? Omp.DIAL.outer : Omp.DIAL.inner
                    const start = ((hour % 12) / 12) * 2 * Math.PI - Math.PI / 2
                    context.beginPath()
                    context.arc(Omp.DIAL.size / 2, Omp.DIAL.size / 2, radius, start, start + (2 * Math.PI) / 12, false)
                    context.stroke()
                }
            }
        }
        Repeater {
            model: 24
            delegate: Rectangle {
                id: hourButton
                required property int index
                readonly property var at: Omp.dialPoint(index)
                readonly property bool allowed: face.allowed(index)
                readonly property bool lit: index === face.focusHour
                x: at.x - width / 2
                y: at.y - height / 2
                width: Omp.DIAL.button
                height: Omp.DIAL.button
                radius: width / 2
                color: lit ? Theme.accentFill : hourHover.hovered && allowed ? Theme.l2 : "transparent"
                Accessible.role: Accessible.Button
                Accessible.name: Omp.dialHourWords(index)
                Accessible.checked: index === face.value
                HoverHandler { id: hourHover }
                TapHandler {
                    enabled: hourButton.allowed
                    onTapped: {
                        face.focusHour = hourButton.index
                        face.chosen(hourButton.index)
                    }
                }
                Label {
                    anchors.centerIn: parent
                    text: hourButton.index % 12 === 0 ? 12 : hourButton.index % 12
                    color: hourButton.lit ? "#ffffff" : !hourButton.allowed ? Qt.rgba(Theme.t3.r, Theme.t3.g, Theme.t3.b, 0.4)
                           : hourButton.index < 12 ? Theme.t1 : Theme.t2
                    font.pixelSize: hourButton.index < 12 ? Theme.px(13) : Theme.small
                    font.weight: hourButton.lit ? Font.Medium : Font.Normal
                }
            }
        }
    }
    Label {
        visible: face.length > 0
        Layout.alignment: Qt.AlignHCenter
        text: "From " + Omp.dialHourWords(face.focusHour) + " to " + Omp.dialHourWords((face.focusHour + face.length) % 24)
        color: Theme.t2
        font.pixelSize: Theme.small
    }
    Label {
        Layout.alignment: Qt.AlignHCenter
        text: "a.m. on the outer ring, p.m. on the inner"
        color: Theme.t3
        font.pixelSize: Theme.px(11)
    }
}
