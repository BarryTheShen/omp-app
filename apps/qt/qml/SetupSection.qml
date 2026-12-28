import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

ColumnLayout {
    id: setupSection
    property string record: ""
    property var setupDialog
    signal setupRequested()
    signal undoRequested()
    function refreshRecord() { record = session.setupRecord() }
    Component.onCompleted: refreshRecord()
    spacing: 0

    // The web's section (`SetupSection.tsx`): its heading 24 px down, then the row (`py-3`, a line of l1 under it).
    Label {
        Layout.topMargin: 24
        text: "Set up"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    AppLine {
        title: "Set up Lantern Bay"
        words: {
            let message = "A few questions about how you work, then the settings that fit, shown before anything changes."
            try {
                const saved = JSON.parse(setupSection.record)
                if (saved && saved.at && Array.isArray(saved.changes))
                    message += " Last run " + new Date(saved.at).toLocaleString() + ": " + saved.changes.length + " " + (saved.changes.length === 1 ? "setting" : "settings") + " changed."
            } catch (error) {}
            return message
        }
        ruled: true
        AppButton {
            size: "sm"
            variant: "ghost"
            text: "Undo setup"
            visible: setupSection.record !== ""
            enabled: session.config !== ""
            onClicked: setupSection.undoRequested()
        }
        AppButton { size: "sm"; variant: "outline"; text: "Set up"; onClicked: setupSection.setupRequested() }
    }
    Connections {
        // The dialog comes from the sheet once it is built: no target until then.
        target: setupSection.setupDialog || null
        ignoreUnknownSignals: true
        function onSavedChanged() { setupSection.refreshRecord() }
    }
}
