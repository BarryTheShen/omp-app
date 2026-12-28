import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// The message box's `/` and `@` menu (`ComposerMenu.tsx`): omp's commands, or the folder's files and folders and omp's
// extensions' rows to mention, over the box. The box keeps the keys: Up and Down move the highlight, Enter or Tab take
// the row, Esc puts the menu away (`BoxMenu.qml`); a click takes a row too.
Rectangle {
    id: menu
    objectName: "composer-menu"
    property var rows: []
    property int active: 0
    property string label: ""
    property string empty: ""
    signal picked(int index)

    implicitHeight: column.implicitHeight + 10
    radius: Theme.radius(12)
    color: Theme.pop
    border.color: Theme.l2
    Accessible.role: Accessible.List
    Accessible.name: label
    PressStop {}

    ColumnLayout {
        id: column
        anchors.fill: parent
        anchors.margins: 5
        spacing: 0
        Label {
            visible: menu.rows.length === 0
            Layout.margins: 6
            text: menu.empty
            color: Theme.t3
            font.pixelSize: Theme.px(13)
        }
        ListView {
            id: list
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(contentHeight, 288)
            ScrollBar.vertical: AppScrollBar {}
            visible: menu.rows.length > 0
            clip: true
            model: menu.rows
            currentIndex: menu.active
            boundsBehavior: Flickable.StopAtBounds
            onCurrentIndexChanged: positionViewAtIndex(currentIndex, ListView.Contain)
            delegate: Rectangle {
                id: row
                required property var modelData
                required property int index
                width: ListView.view.width
                implicitHeight: Theme.body * 1.4 + 12
                readonly property bool lit: row.index === menu.active || rowHover.hovered
                radius: Theme.radius(6)
                color: lit ? Theme.l1 : "transparent"
                Accessible.role: Accessible.ListItem
                Accessible.name: row.modelData.label + (row.modelData.detail !== "" ? ", " + row.modelData.detail : "")
                Accessible.selected: row.index === menu.active
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 8
                    anchors.rightMargin: 8
                    spacing: 8
                    Icon {
                        shape: ({ command: "square-slash", directory: "folder", extension: "puzzle" })[row.modelData.kind] ?? "file"
                        color: row.lit ? Theme.t1 : Theme.t3
                    }
                    Label {
                        text: row.modelData.label
                        color: Theme.t1
                        font.family: Theme.mono
                        font.pixelSize: Theme.px(13)
                        elide: Text.ElideMiddle
                        Layout.maximumWidth: row.width * 0.6
                    }
                    Label {
                        Layout.fillWidth: true
                        text: row.modelData.detail
                        color: row.lit ? Theme.t2 : Theme.t3
                        font.pixelSize: Theme.px(12)
                        elide: Text.ElideRight
                    }
                }
                HoverHandler { id: rowHover }
                TapHandler { onTapped: menu.picked(row.index) }
            }
        }
    }
}
