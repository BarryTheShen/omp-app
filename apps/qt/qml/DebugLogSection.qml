import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// Settings → App → Debug log, as the web's `DebugLog.tsx`: the server's report of what the app did (`A0.app.debugReport`:
// its versions, the end of its log, the page's errors), saved as one file in this computer's Downloads to attach to an
// issue. The server keeps prompts, file contents and keys out of it.
ColumnLayout {
    id: debugLog
    objectName: "debug-log"
    property bool saving: false
    property string said: ""
    property bool failed: false
    readonly property PortCalls calls: PortCalls {}

    function save() {
        saving = true
        said = ""
        calls.call("A0.app", "debugReport", {}, (answer) => {
            debugLog.saving = false
            const saved = JSON.parse(session.saveDownload(answer.fileName, answer.text))
            debugLog.failed = saved.error !== undefined
            debugLog.said = saved.error !== undefined ? "The debug log could not be saved: " + saved.error
                : "Saved " + answer.fileName + " to your downloads. Attach it to an issue."
        }, (words) => {
            debugLog.saving = false
            debugLog.failed = true
            // The server's own words (a run without logging says so), else the web's.
            debugLog.said = words !== "" ? words : "The debug log could not be saved. Try again."
        })
    }

    spacing: 0
    Label {
        Layout.topMargin: 24
        text: "Debug log"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: "What the app did, as one file to attach to an issue when something goes wrong: its versions, the last lines of its log and the page's errors. It never holds your prompts, file contents or keys; file paths and error messages can be in it, so look it over before you share it."
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    ColumnLayout {
        Layout.fillWidth: true
        Layout.topMargin: 12
        spacing: 8
        AppButton {
            size: "sm"
            variant: "outline"
            enabled: !debugLog.saving
            text: debugLog.saving ? "Saving…" : "Save debug log"
            onClicked: debugLog.save()
        }
        Label {
            visible: debugLog.said !== ""
            Layout.fillWidth: true
            text: debugLog.said
            color: debugLog.failed ? Theme.bad : Theme.t2
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
            Accessible.role: debugLog.failed ? Accessible.AlertMessage : Accessible.StatusBar
        }
    }
}
