import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "omp.mjs" as Omp

// Settings → App → omp, as the web's `OmpSection.tsx`: the omp the chats run on; and where a job beside the app updates
// omp at night (`A0.app.ompUpdates`), automatic updates on or off, how often it looks for a new omp and from when it
// installs one (a clock, as the web's `HourDial.tsx`), Update now, what its last run came to and what it does now, a
// new omp ready to move to, and why updates stopped. An Update now waiting, or the job at work, is read again every 10 s.
ColumnLayout {
    id: omp
    objectName: "omp-updates"
    property var version: undefined
    property var updates: null
    property bool saving: false
    property string problem: ""
    // The Custom… field's text, or null while it is closed.
    property var typing: null
    readonly property PortCalls calls: PortCalls {}
    readonly property var job: updates === null ? null : updates.job
    readonly property var schedule: updates === null ? undefined : updates.schedule
    readonly property string window: schedule === undefined ? "" : Omp.windowWords(schedule.installHour)
    readonly property bool following: updates !== null && (updates.request !== null || (job !== null && job.running !== undefined))

    function dayOf(at) {
        return new Date(at).toLocaleDateString(Qt.locale("en_US"), "MMM d")
    }
    function timeOf(at) {
        return new Date(at).toLocaleTimeString(Qt.locale("en_US"), "h:mm AP")
    }
    function read() {
        calls.call("A0.app", "ompUpdates", {}, (answer) => { omp.updates = answer },
                   (words) => { if (omp.updates === null) omp.problem = "What the omp updates last did could not be read: " + words })
    }
    function save(change, failed) {
        saving = true
        problem = ""
        calls.call("A0.app", "setOmpUpdates", change, (answer) => {
            omp.updates = answer
            omp.saving = false
        }, (words) => {
            omp.problem = failed + ": " + words
            omp.saving = false
        })
    }
    function updateNow() {
        saving = true
        problem = ""
        calls.call("A0.app", "requestOmpUpdate", {}, (answer) => {
            omp.updates = answer
            omp.saving = false
        }, (words) => {
            omp.problem = "Update now was not asked: " + words
            omp.saving = false
        })
    }
    Component.onCompleted: {
        calls.call("A0.app", "serverInfo", {}, (answer) => {
            omp.version = answer.omp === undefined || answer.omp === null ? null : answer.omp.version
        }, () => {})
        read()
    }
    Timer {
        interval: 10000
        repeat: true
        running: omp.following && omp.visible
        onTriggered: omp.read()
    }

    spacing: 0
    Label {
        Layout.topMargin: 24
        text: "omp"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: omp.version === undefined ? " " : omp.version === null ? "This server found no omp to run." : "Your chats run on omp " + omp.version + "."
        color: Theme.t2
        font.pixelSize: Theme.body
    }

    // The job's settings: only where a job beside the app has run.
    ColumnLayout {
        visible: omp.updates !== null && omp.schedule !== undefined && omp.job !== null
        Layout.fillWidth: true
        spacing: 10
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 16
            SettingText {
                title: "Automatic updates"
                detail: omp.schedule === undefined ? "" : Omp.ended(Omp.everyWords(omp.schedule.everyNights)
                    + " a newer omp is tested on its own. When it passes, the app moves to it " + omp.window + ", with every chat paused across the move")
            }
            AppSwitch {
                checked: omp.updates !== null && omp.updates.enabled
                enabled: !omp.saving
                Accessible.name: "Automatic omp updates"
                onToggled: omp.save({ enabled: checked }, "The switch was not saved")
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 16
            SettingText {
                title: "Look for a new omp"
                detail: "How often the job looks for a newer omp to test."
            }
            SettingRow.Picker {
                id: nightsPick
                readonly property var choices: omp.schedule === undefined ? [] : Omp.menuChoices(Omp.NIGHT_PRESETS, omp.schedule.everyNights, Omp.nightsLabel)
                implicitWidth: 168
                enabled: !omp.saving
                model: choices.map((each) => each.label)
                currentIndex: omp.schedule === undefined ? -1 : choices.findIndex((each) => each.value === String(omp.schedule.everyNights))
                Accessible.name: "Look for a new omp"
                onActivated: (index) => {
                    const picked = choices[index]
                    if (picked.value === "custom") omp.typing = String(omp.schedule.everyNights)
                    else {
                        omp.typing = null
                        if (Number(picked.value) !== omp.schedule.everyNights) omp.save({ everyNights: Number(picked.value) }, "How often was not saved")
                    }
                    currentIndex = Qt.binding(() => omp.schedule === undefined ? -1 : choices.findIndex((each) => each.value === String(omp.schedule.everyNights)))
                }
            }
        }
        // Custom…: any number of nights in the job's range.
        RowLayout {
            visible: omp.typing !== null
            Layout.alignment: Qt.AlignRight
            spacing: 8
            readonly property real typed: omp.typing === null || omp.typing.trim() === "" ? NaN : Number(omp.typing)
            readonly property bool valid: Number.isInteger(typed) && typed >= Omp.NIGHTS.least && typed <= Omp.NIGHTS.most
            SettingRow.Field {
                id: customField
                implicitWidth: 64
                text: omp.typing === null ? "" : omp.typing
                inputMethodHints: Qt.ImhDigitsOnly
                validator: IntValidator { bottom: Omp.NIGHTS.least; top: Omp.NIGHTS.most }
                Accessible.name: "Look for a new omp, custom"
                onTextEdited: omp.typing = text
                onAccepted: setNights.clicked()
                Keys.onEscapePressed: omp.typing = null
            }
            Label { text: "nights (" + Omp.NIGHTS.least + " to " + Omp.NIGHTS.most + ")"; color: Theme.t2; font.pixelSize: Theme.small }
            SettingRow.Plain {
                id: setNights
                outlined: true
                enabled: parent.valid && !omp.saving
                text: "Set"
                onClicked: {
                    if (!enabled) return
                    const nights = parent.typed
                    omp.typing = null
                    if (nights !== omp.schedule.everyNights) omp.save({ everyNights: nights }, "How often was not saved")
                }
            }
            SettingRow.Plain { text: "Cancel"; onClicked: omp.typing = null }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 16
            SettingText {
                title: "Install from"
                detail: Omp.ended("A new omp that passed installs " + omp.window + ". Every chat is paused for the move, a reply under way too, and goes on after it")
            }
            SettingRow.Plain {
                id: dialButton
                outlined: true
                enabled: !omp.saving
                text: omp.schedule === undefined ? "" : String(omp.schedule.installHour).padStart(2, "0") + ":00   " + Omp.dialHourWords(omp.schedule.installHour)
                Accessible.name: "Install from: " + (omp.schedule === undefined ? "" : Omp.dialHourWords(omp.schedule.installHour))
                onClicked: dial.open()
                HourDial {
                    id: dial
                    y: dialButton.height + 4
                    x: dialButton.width - width
                    value: omp.schedule === undefined ? 3 : omp.schedule.installHour
                    onChosen: (hour) => {
                        dial.close()
                        if (hour !== omp.schedule.installHour) omp.save({ installHour: hour }, "The install hour was not saved")
                    }
                }
            }
        }
        RowLayout {
            Layout.fillWidth: true
            Layout.topMargin: 12
            spacing: 16
            SettingText {
                title: "Update now"
                detail: Omp.ended("Looks for a newer omp now and tests it on its own, which takes about 45 minutes. One that passes installs " + omp.window + ", also while automatic updates are off")
            }
            SettingRow.Plain {
                outlined: true
                enabled: !omp.saving && !omp.following
                text: "Update now"
                onClicked: omp.updateNow()
            }
        }
        // What the job does now, and what it came to.
        Label {
            visible: omp.updates !== null && omp.updates.request !== null && omp.job !== null && omp.job.running === undefined
            Layout.fillWidth: true
            text: visible ? "Update now, asked at " + omp.timeOf(omp.updates.request.at) + ": it starts in a moment." : ""
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.StatusBar
        }
        Label {
            visible: omp.job !== null && omp.job.running !== undefined
            Layout.fillWidth: true
            text: visible ? omp.job.running : ""
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.StatusBar
        }
        Label {
            Layout.fillWidth: true
            text: omp.job === null ? "" : "Last run, " + omp.dayOf(omp.job.lastNight.at) + ": " + omp.job.lastNight.result
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            visible: omp.job !== null && omp.job.pending !== undefined
            Layout.fillWidth: true
            text: !visible ? ""
                  : omp.updates.enabled || omp.job.byRequest === true
                    ? Omp.ended("omp " + omp.job.pending + " is ready: the app moves to it " + omp.window)
                    : "omp " + omp.job.pending + " is ready, and waits until automatic updates are on."
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            visible: omp.job !== null && omp.job.blocked !== undefined
            Layout.fillWidth: true
            text: visible ? "Updates stopped until someone looks: " + omp.job.blocked : ""
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.AlertMessage
        }
    }
    Label {
        visible: omp.problem !== ""
        Layout.fillWidth: true
        text: omp.problem
        color: Theme.bad
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }

    // One setting's name and what it does, left of its control.
    component SettingText: ColumnLayout {
        property string title: ""
        property string detail: ""
        Layout.fillWidth: true
        spacing: 2
        Label { text: parent.title; color: Theme.t1; font.pixelSize: Theme.body }
        Label {
            Layout.fillWidth: true
            text: parent.detail
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
    }

    // The day's hours on a clock, a.m. on the outer ring and p.m. on the inner, the install's two hours from the one
    // picked drawn as an arc; 10 and 11 p.m. are greyed (the window must end by 11 p.m.). The arrows move the
    // highlight, Enter picks it.
    component HourDial: Popup {
        id: hourDial
        property int value: 3
        property int focusHour: value
        signal chosen(int hour)
        onOpened: {
            focusHour = value
            face.forceActiveFocus()
        }
        padding: 12
        background: Rectangle { radius: Theme.radius(8); color: Theme.pop; border.color: Theme.l3 }
        contentItem: ColumnLayout {
            spacing: 6
            Item {
                id: face
                implicitWidth: Omp.DIAL.size
                implicitHeight: Omp.DIAL.size
                focus: true
                Accessible.role: Accessible.Grouping
                Accessible.name: "Install from"
                Keys.onPressed: (event) => {
                    const step = event.key === Qt.Key_Right || event.key === Qt.Key_Down ? 1
                               : event.key === Qt.Key_Left || event.key === Qt.Key_Up ? -1 : 0
                    if (step !== 0) {
                        hourDial.focusHour = Math.min(Omp.HOURS.most, Math.max(Omp.HOURS.least, hourDial.focusHour + step))
                        event.accepted = true
                    } else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Space) {
                        hourDial.chosen(hourDial.focusHour)
                        event.accepted = true
                    }
                }
                Rectangle {
                    anchors.fill: parent
                    anchors.margins: 2
                    radius: width / 2
                    color: Theme.l1
                }
                // The window: two hours from the one in focus, each an arc on its ring.
                Canvas {
                    id: arcs
                    anchors.fill: parent
                    readonly property int from: hourDial.focusHour
                    onFromChanged: requestPaint()
                    onPaint: {
                        const context = getContext("2d")
                        context.reset()
                        context.lineWidth = Omp.DIAL.button
                        context.lineCap = "round"
                        context.strokeStyle = Qt.rgba(Theme.accent.r, Theme.accent.g, Theme.accent.b, 0.5)
                        for (let k = 0; k < 2; k += 1) {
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
                        readonly property bool allowed: index >= Omp.HOURS.least && index <= Omp.HOURS.most
                        readonly property bool lit: index === hourDial.focusHour
                        x: at.x - width / 2
                        y: at.y - height / 2
                        width: Omp.DIAL.button
                        height: Omp.DIAL.button
                        radius: width / 2
                        color: lit ? Theme.accentFill : hourHover.hovered && allowed ? Theme.l2 : "transparent"
                        Accessible.role: Accessible.Button
                        Accessible.name: Omp.dialHourWords(index)
                        Accessible.checked: index === hourDial.value
                        HoverHandler { id: hourHover }
                        TapHandler {
                            enabled: hourButton.allowed
                            onTapped: {
                                hourDial.focusHour = hourButton.index
                                hourDial.chosen(hourButton.index)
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
                Layout.alignment: Qt.AlignHCenter
                text: "From " + Omp.dialHourWords(hourDial.focusHour) + " to " + Omp.dialHourWords((hourDial.focusHour + 2) % 24)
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
    }
}
