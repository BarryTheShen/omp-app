import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "look.mjs" as Look

// Settings → App → Workspaces, as the web's `WorkspacesSection.tsx`: how long an unused workspace stays open.
ColumnLayout {
    id: workspacesSection
    spacing: 0

    Label {
        Layout.topMargin: 24
        text: "Workspaces"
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
            Label { text: "Close workspaces not used for"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "A workspace you have not had in front for this long closes by itself, unless it is pinned, or its chat works or waits for you. Its chat stays in the list, and Reopen (Ctrl+Shift+T) brings the workspace back. Kept in this browser."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        AppSelect {
            Layout.minimumWidth: 144
            Accessible.name: "Close workspaces not used for"
            model: ["1 hour", "12 hours", "1 day", "1 week", "Never"]
            currentIndex: session.closeAfter === 1 ? 0 : session.closeAfter === 12 ? 1 : session.closeAfter === 24 ? 2 : session.closeAfter === 168 ? 3 : 4
            // Kept here at once, and in the look, which other devices showing the same look follow (the web's `lookHere`).
            onActivated: (index) => {
                const hours = [1, 12, 24, 168, 0][index]
                session.chooseCloseAfter(hours)
                const look = Look.readLook(session.look)
                session.changeLook(JSON.stringify(Object.assign({}, look, { closeAfter: hours === 0 ? "never" : hours })))
            }
        }
    }
    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l1 }
}
