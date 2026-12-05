import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ColumnLayout {
    id: setupSection
    property string record: ""
    property var setupDialog
    signal setupRequested()
    signal undoRequested()
    function refreshRecord() { record = session.setupRecord() }
    Component.onCompleted: refreshRecord()
    spacing: 8

    Label {
        Layout.topMargin: 16
        text: "Set up"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    RowLayout {
        Layout.fillWidth: true
        spacing: 12
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 3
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
        PanelButton {
            text: "Undo setup"
            visible: setupSection.record !== ""
            enabled: session.config !== ""
            onClicked: setupSection.undoRequested()
        }
        PanelButton { text: "Set up"; onClicked: setupSection.setupRequested() }
    }
    Connections {
        // The dialog comes from the sheet once it is built: no target until then.
        target: setupSection.setupDialog || null
        ignoreUnknownSignals: true
        function onSavedChanged() { setupSection.refreshRecord() }
    }
}
