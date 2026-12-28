import QtQuick
import QtQuick.Controls

// A row under a chat whose helpers are unfolded in the list (the web's `sidebar/HelperRows.tsx`): one of them with what it
// does or came to and for how long, or the way to all of them. `item` as `helperlist.mjs` gives it.
AbstractButton {
    id: row
    required property var item
    readonly property bool all: item.kind === "all"
    /** It is the one in the middle of the window. */
    property bool selected: false
    /** The keys go to the next (1) or the previous (-1) row. */
    signal stepFocus(int step)
    implicitHeight: 32
    activeFocusOnTab: true
    Accessible.name: item.label
    Accessible.checked: selected
    Keys.onReturnPressed: clicked()
    Keys.onEnterPressed: clicked()
    Keys.onTabPressed: stepFocus(1)
    Keys.onBacktabPressed: stepFocus(-1)
    Keys.onDownPressed: stepFocus(1)
    Keys.onUpPressed: stepFocus(-1)
    background: Rectangle {
        radius: Theme.radius(6)
        color: row.selected ? Theme.l2 : row.hovered ? Theme.l1 : "transparent"
        border.width: row.activeFocus ? 2 : 0
        border.color: Theme.accent
    }
    contentItem: Item {
        Rectangle {
            x: 24
            anchors.verticalCenter: parent.verticalCenter
            visible: !row.all && (row.item.works === true || row.item.failed === true)
            width: 6
            height: 6
            radius: 3
            color: row.item.works === true ? Theme.live : Theme.badBase
        }
        Label {
            id: name
            x: 38
            y: row.all ? (parent.height - height) / 2 : (parent.height - height - doing.height) / 2
            width: Math.max(0, (time.visible ? time.x : parent.width) - x - 8)
            text: row.all ? row.item.text : row.item.name
            textFormat: Text.PlainText
            color: row.selected || row.hovered ? Theme.t1 : row.all ? Theme.t3 : Theme.t2
            font.pixelSize: Theme.small
            elide: Text.ElideRight
        }
        Label {
            id: time
            anchors.baseline: name.baseline
            x: parent.width - width - 8
            visible: text !== ""
            text: row.item.time ?? ""
            color: Theme.t3
            font.pixelSize: Theme.px(11)
            font.features: ({ "tnum": 1 })
        }
        Label {
            id: doing
            x: 38
            y: name.y + name.height
            width: Math.max(0, parent.width - x - 8)
            visible: !row.all
            text: row.item.doing ?? ""
            textFormat: Text.PlainText
            color: Theme.t3
            font.pixelSize: Theme.px(11)
            elide: Text.ElideRight
            maximumLineCount: 1
        }
    }
}
