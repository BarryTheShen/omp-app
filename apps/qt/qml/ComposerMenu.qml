import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// The message box's `/` and `@` menu (`ComposerMenu.tsx`): omp's commands, or the folder's files and folders to
// mention, over the box. The box keeps the keys: Up and Down move the highlight, Enter or Tab take the row, Esc puts the
// menu away (`ChatView`); a click takes a row too.
Rectangle {
    id: menu
    objectName: "composer-menu"
    property var rows: []
    property int active: 0
    property string label: ""
    property string empty: ""
    signal picked(int index)

    implicitHeight: Math.min(320, column.implicitHeight + 12)
    radius: Theme.radius(10)
    color: Theme.pop
    border.color: Theme.l3
    Accessible.role: Accessible.List
    Accessible.name: label

    ColumnLayout {
        id: column
        anchors.fill: parent
        anchors.margins: 6
        spacing: 2
        Label {
            Layout.leftMargin: 6
            text: menu.label
            color: Theme.t3
            font.pixelSize: Theme.px(11)
        }
        Label {
            visible: menu.rows.length === 0
            Layout.leftMargin: 6
            Layout.bottomMargin: 4
            text: menu.empty
            color: Theme.t3
            font.pixelSize: Theme.px(13)
        }
        ListView {
            id: list
            Layout.fillWidth: true
            Layout.preferredHeight: Math.min(contentHeight, 280)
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
                implicitHeight: 28
                radius: Theme.radius(6)
                color: row.index === menu.active ? Theme.l2 : rowHover.hovered ? Theme.l1 : "transparent"
                Accessible.role: Accessible.ListItem
                Accessible.name: row.modelData.label + (row.modelData.detail !== "" ? ", " + row.modelData.detail : "")
                Accessible.selected: row.index === menu.active
                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 8
                    anchors.rightMargin: 8
                    spacing: 10
                    Icon {
                        visible: row.modelData.kind === "directory" || row.modelData.kind === "file"
                        shape: row.modelData.kind === "directory" ? "folder" : "file"
                        color: Theme.t3
                    }
                    Label {
                        text: row.modelData.label
                        color: Theme.t1
                        font.family: row.modelData.kind === "command" ? Theme.sans : Theme.mono
                        font.pixelSize: Theme.px(13)
                        elide: Text.ElideMiddle
                        Layout.maximumWidth: row.width * 0.6
                    }
                    Label {
                        Layout.fillWidth: true
                        text: row.modelData.detail
                        color: Theme.t3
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
