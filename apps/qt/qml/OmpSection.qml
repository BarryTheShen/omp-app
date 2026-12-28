import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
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
    // The server names its time zone with its usage rules, which go by it; until it has, the hours are said to be its own.
    property var ahead: null
    readonly property string window: schedule === undefined ? "" : Omp.windowWords(schedule.installHour, ahead)
    /** The install hour on this computer's clock. */
    readonly property int hour: schedule === undefined ? 3 : Omp.hourHere(schedule.installHour, ahead)
    readonly property bool following: updates !== null && (updates.request !== null || (job !== null && job.running !== undefined))

    function dayOf(at) {
        return new Date(at).toLocaleDateString(Qt.locale("en_US"), "MMM d")
    }
    function timeOf(at) {
        return new Date(at).toLocaleTimeString(Qt.locale("en_US"), "h:mm AP")
    }
    function read() {
        calls.call("A0.app", "ompUpdates", {}, (answer) => { omp.updates = answer },
                   (words) => { if (omp.updates === null) omp.problem = "What the " + Omp.OMP + " updates last did could not be read: " + words })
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
        calls.call("A0.chatSession", "usageRules", {}, (answer) => {
            omp.ahead = Omp.hoursAhead(session.zoneMinutes(answer.timeZone), -new Date().getTimezoneOffset())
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
        text: Omp.OMP
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: omp.version === undefined ? " " : omp.version === null ? "This server found no " + Omp.OMP + " to run." : "Your chats run on " + Omp.OMP + " " + omp.version + "."
        color: Theme.t2
        font.pixelSize: Theme.body
    }

    // The job's settings: only where a job beside the app has run.
    ColumnLayout {
        visible: omp.updates !== null && omp.schedule !== undefined && omp.job !== null
        Layout.fillWidth: true
        spacing: 0
        AppLine {
            title: "Automatic updates"
            words: omp.schedule === undefined ? "" : Omp.ended(Omp.everyWords(omp.schedule.everyNights)
                    + " a newer " + Omp.OMP + " is tested on its own. When it passes, the app moves to it " + omp.window + ", with every chat paused across the move")
            AppSwitch {
                on: omp.updates !== null && omp.updates.enabled
                enabled: !omp.saving
                Accessible.name: "Automatic " + Omp.OMP + " updates"
                onToggled: omp.save({ enabled: checked }, "The switch was not saved")
            }
        }
        AppLine {
            title: "Look for a new " + Omp.OMP
            words: "How often the job looks for a newer " + Omp.OMP + " to test."
            SettingRow.Picker {
                id: nightsPick
                readonly property var choices: omp.schedule === undefined ? [] : Omp.menuChoices(Omp.NIGHT_PRESETS, omp.schedule.everyNights, Omp.nightsLabel)
                implicitWidth: 168
                enabled: !omp.saving
                model: choices.map((each) => each.label)
                currentIndex: omp.schedule === undefined ? -1 : choices.findIndex((each) => each.value === String(omp.schedule.everyNights))
                Accessible.name: "Look for a new " + Omp.OMP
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
            Layout.bottomMargin: 12
            spacing: 8
            readonly property real typed: omp.typing === null || omp.typing.trim() === "" ? NaN : Number(omp.typing)
            readonly property bool valid: Number.isInteger(typed) && typed >= Omp.NIGHTS.least && typed <= Omp.NIGHTS.most
            SettingRow.Field {
                id: customField
                implicitWidth: 64
                text: omp.typing === null ? "" : omp.typing
                inputMethodHints: Qt.ImhDigitsOnly
                validator: IntValidator { bottom: Omp.NIGHTS.least; top: Omp.NIGHTS.most }
                Accessible.name: "Look for a new " + Omp.OMP + ", custom"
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
        AppLine {
            title: "Install from"
            words: Omp.ended("A new " + Omp.OMP + " that passed installs " + omp.window) + " Every chat is paused for the move, a reply under way too, and goes on after it."
            SettingRow.Plain {
                id: dialButton
                outlined: true
                enabled: !omp.saving
                text: omp.schedule === undefined ? "" : String(omp.hour).padStart(2, "0") + ":00   " + Omp.dialHourWords(omp.hour)
                Accessible.name: "Install from: " + (omp.schedule === undefined ? "" : Omp.dialHourWords(omp.hour))
                onClicked: dial.open()
                HourDial {
                    id: dial
                    y: dialButton.height + 4
                    x: dialButton.width - width
                    value: omp.hour
                    onChosen: (hour) => {
                        dial.close()
                        if (hour !== omp.hour) omp.save({ installHour: Omp.hourHere(hour, -(omp.ahead || 0)) }, "The install hour was not saved")
                    }
                }
            }
        }
        AppLine {
            title: "Update now"
            words: Omp.ended("Looks for a newer " + Omp.OMP + " now and tests it on its own, which takes about 45 minutes. One that passes installs " + omp.window + ", also while automatic updates are off")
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
            Layout.topMargin: 4
            text: omp.job === null ? "" : "Last run, " + omp.dayOf(omp.job.lastNight.at) + ": " + omp.job.lastNight.result
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            visible: omp.job !== null && omp.job.pending !== undefined
            Layout.fillWidth: true
            Layout.topMargin: 4
            text: !visible ? ""
                  : omp.updates.enabled || omp.job.byRequest === true
                    ? Omp.ended(Omp.OMP + " " + omp.job.pending + " is ready: the app moves to it " + omp.window)
                    : Omp.OMP + " " + omp.job.pending + " is ready, and waits until automatic updates are on."
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Label {
            visible: omp.job !== null && omp.job.blocked !== undefined
            Layout.fillWidth: true
            Layout.topMargin: 4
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
        Layout.topMargin: 8
        text: omp.problem
        color: Theme.bad
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }

    // The day's hours on a clock, a.m. on the outer ring and p.m. on the inner, the install's two hours from the one
    // picked drawn as an arc; the server's 10 and 11 p.m. are greyed (the window must end by its 11 p.m.). The arrows move the
    // highlight, Enter picks it.
    component HourDial: Popup {
        id: hourDial
        property int value: 3
        signal chosen(int hour)
        onOpened: {
            face.focusHour = value
            face.forceActiveFocus()
        }
        padding: 12
        // Whole in the window, also from a button near its foot.
        margins: 8
        background: PopSurface { radius: Theme.radius(8) }
        contentItem: HourFace {
            id: face
            label: "Install from"
            value: hourDial.value
            allowed: (hour) => Omp.mayInstallFrom(hour, omp.ahead)
            length: 2
            onChosen: (hour) => hourDial.chosen(hour)
        }
    }
}
