import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "working.mjs" as W

// The line above the message box (#9), as the web's `WorkingRow` and `PausedRow`: while omp works, a live dot, the step
// it is on, the time on it and Pause (omp's /pause: every agent holds at its next step); while the chat is paused, how
// long, why (a usage hold, the messages sent meanwhile) and Resume; otherwise its room stays, so the chat above does not
// move when a turn starts or ends. `status` is the session's `chatStatus`.
Item {
    id: line
    property var status: null
    /** Messages sent here while the chat is paused: they wait, and the line says so. */
    property var held: []
    signal pause()
    signal resume()
    // The line's 20 px and what is left of the 8 under it (the column's own gap is 6).
    implicitHeight: 22

    readonly property bool paused: status !== null && status.pausedAt !== null && status.pausedAt !== undefined
    readonly property var activity: status !== null && status.activity ? status.activity : null
    property double now: Date.now()
    Timer {
        interval: 1000
        repeat: true
        running: line.visible && (line.paused || line.activity !== null)
        triggeredOnStart: true
        onTriggered: line.now = Date.now()
    }

    /** omp's own words for a pause (pi-tui `pause-screen.ts`). */
    readonly property string pauseWords: "Main agent, subagents, and advisor hold at their next step. In-flight calls finish; nothing new starts until you resume. Steering and follow-ups already queued send after you resume."
    function clock(ms) { return new Date(ms).toLocaleTimeString(Qt.locale(), Locale.ShortFormat) }
    readonly property string reason: {
        const usage = status !== null ? status.usagePause : null
        return usage && usage.hold ? W.holdReason(usage.percent, usage.hold, clock) : ""
    }

    // While omp works.
    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: 4
        anchors.rightMargin: 4
        anchors.bottomMargin: 2
        visible: line.activity !== null && !line.paused
        spacing: 8
        Rectangle { implicitWidth: 6; implicitHeight: 6; radius: 3; color: Theme.live }
        Label {
            Layout.maximumWidth: line.width - 160
            text: line.activity ? line.activity.label : ""
            elide: Text.ElideRight
            color: Theme.t2
            font.pixelSize: Theme.px(12)
            Accessible.role: Accessible.StaticText
        }
        Label {
            text: line.activity ? W.workingClock(line.now - line.activity.since) : ""
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            font.features: ({ "tnum": 1 })
        }
        Item { Layout.fillWidth: true }
        LineButton {
            text: "Pause"
            tip: "Every agent holds at its next step; a reply or tool under way finishes"
            onClicked: line.pause()
        }
    }

    // While the chat is paused.
    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: 4
        anchors.rightMargin: 4
        anchors.bottomMargin: 2
        visible: line.paused
        spacing: 8
        HoverHandler { id: pausedHover }
        ToolTip.visible: pausedHover.hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: line.pauseWords
        Icon { shape: "pause"; size: 14; color: Theme.warn }
        Label { text: "Paused"; color: Theme.t1; font.pixelSize: Theme.px(12); font.weight: 500 }
        Label {
            text: line.paused ? W.pauseClock(line.now - line.status.pausedAt) : ""
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            font.features: ({ "tnum": 1 })
        }
        Label {
            visible: line.reason !== ""
            Layout.maximumWidth: line.width - 300
            text: line.reason
            elide: Text.ElideRight
            color: Theme.t3
            font.pixelSize: Theme.px(12)
        }
        Label {
            visible: line.held.length > 0 || line.reason === ""
            Layout.fillWidth: true
            text: line.held.length > 0
                ? (line.held.length === 1 ? "1 message waits" : line.held.length + " messages wait")
                : "Every agent holds at its next step"
            elide: Text.ElideRight
            color: Theme.t3
            font.pixelSize: Theme.px(12)
        }
        Item { Layout.fillWidth: line.held.length === 0 && line.reason !== "" }
        LineButton { text: "Resume"; strong: true; onClicked: line.resume() }
        Row {
            spacing: 3
            Rectangle {
                anchors.verticalCenter: parent.verticalCenter
                width: esc.implicitWidth + 10
                height: 17
                radius: Theme.radius(4)
                color: "transparent"
                border.color: Theme.l2
                Label { id: esc; anchors.centerIn: parent; text: "esc"; color: Theme.t3; font.family: Theme.mono; font.pixelSize: Theme.px(11) }
            }
            Label { anchors.verticalCenter: parent.verticalCenter; text: "to resume"; color: Theme.t3; font.pixelSize: Theme.px(12) }
        }
    }

    // A small text button of the line (the web's `rounded-md px-2 py-0.5`).
    component LineButton: Button {
        id: lineButton
        property bool strong: false
        property string tip: ""
        implicitHeight: 20
        // A click leaves the keys with the message box (Esc there resumes); Tab still reaches it.
        focusPolicy: Qt.TabFocus
        leftPadding: 8
        rightPadding: 8
        Accessible.name: text
        ToolTip.visible: tip !== "" && hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
        contentItem: Label {
            text: lineButton.text
            color: lineButton.strong || lineButton.hovered ? Theme.t1 : Theme.t2
            font.pixelSize: Theme.px(12)
            font.weight: lineButton.strong ? 500 : Font.Normal
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        background: Rectangle { radius: Theme.radius(6); color: lineButton.hovered ? Theme.l1 : "transparent" }
    }
}
