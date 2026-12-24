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
    RowLayout {
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        spacing: 16
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { text: "Set up omp-app"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: {
                    let message = "A few questions about how you use omp, then the settings that fit, shown before anything changes."
                    try {
                        const saved = JSON.parse(setupSection.record)
                        if (saved && saved.at && Array.isArray(saved.changes))
                            message += " Last run " + new Date(saved.at).toLocaleString() + ": " + saved.changes.length + " " + (saved.changes.length === 1 ? "setting" : "settings") + " changed."
                    } catch (error) {}
                    return message
                }
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        AppButton {
            size: "sm"
            variant: "ghost"
            text: "Undo setup"
            visible: setupSection.record !== ""
            enabled: session.config !== ""
            onClicked: setupSection.undoRequested()
        }
        AppButton { size: "sm"; variant: "secondary"; text: "Set up"; onClicked: setupSection.setupRequested() }
    }
    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
    Connections {
        // The dialog comes from the sheet once it is built: no target until then.
        target: setupSection.setupDialog || null
        ignoreUnknownSignals: true
        function onSavedChanged() { setupSection.refreshRecord() }
    }
}
