import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A window's header while the workspace shows more than one (dockview's tab, as the web draws it): 30 px on the page's
// colour with a line under it, the window's own surface from edge to edge, the grip (14 px, t3), its title in 12 px (t1
// for the focused window, t2 for the others) and × at its end.
Rectangle {
    id: header
    property string title: ""
    property bool active: false
    signal closeWanted()
    signal pressed()
    implicitHeight: 30
    color: Theme.panel
    Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.l2 }
    TapHandler { onTapped: header.pressed() }
    RowLayout {
        anchors.fill: parent
        anchors.leftMargin: 12
        anchors.rightMargin: 6
        anchors.bottomMargin: 1
        spacing: 6
        Icon { shape: "grip-vertical"; size: 14; color: Theme.t3 }
        Label {
            Layout.fillWidth: true
            text: header.title
            textFormat: Text.PlainText
            color: header.active ? Theme.t1 : Theme.t2
            font.pixelSize: Theme.small
            elide: Text.ElideRight
        }
        ToolButton {
            id: close
            implicitWidth: 19
            implicitHeight: 19
            padding: 4
            focusPolicy: Qt.NoFocus
            Accessible.name: "Close " + header.title
            onClicked: header.closeWanted()
            contentItem: Item {
                Icon { anchors.centerIn: parent; shape: "window-close"; size: 11; color: close.hovered || header.active ? Theme.t1 : Theme.t2 }
            }
            background: Rectangle { radius: 3; color: close.hovered ? Theme.l1 : "transparent" }
        }
    }
}
