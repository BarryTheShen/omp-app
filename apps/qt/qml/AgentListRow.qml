import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// An agent in the chat list with what it does now or what wakes it next under its name and what it used in seven days, or,
// under it, the chat of one of its open jobs (the web's `AgentRows.tsx`): `item` as `chatlist.mjs` gives it.
AbstractButton {
    id: row
    required property var item
    readonly property bool job: item.kind === "job"
    /** Its page, or its chat, is the one shown. */
    property bool selected: false
    /** The keys go to the next (1) or the previous (-1) row. */
    signal stepFocus(int step)
    /** The helpers of its job's chat unfold, or fold. */
    signal foldHelpers()
    // The web's 28 px for a job; an agent's two lines with 4 px above and under.
    implicitHeight: job ? 28 : 36
    activeFocusOnTab: true
    Accessible.name: item.label
    Accessible.checked: selected
    Keys.onReturnPressed: clicked()
    Keys.onEnterPressed: clicked()
    Keys.onTabPressed: stepFocus(1)
    Keys.onBacktabPressed: stepFocus(-1)
    Keys.onDownPressed: stepFocus(1)
    Keys.onUpPressed: stepFocus(-1)
    Keys.onPressed: (event) => {
        if (!item.helpers || event.key !== (item.unfolded ? Qt.Key_Left : Qt.Key_Right)) return
        foldHelpers()
        event.accepted = true
    }
    background: Rectangle {
        radius: Theme.radius(6)
        color: row.selected ? Theme.l2 : row.hovered ? Theme.l1 : "transparent"
        border.width: row.activeFocus ? 2 : 0
        border.color: Theme.accent
    }
    contentItem: RowLayout {
        spacing: 8
        AgentMark { Layout.leftMargin: row.job ? 24 : 8; kind: row.item.mark }
        ColumnLayout {
            Layout.fillWidth: true
            Layout.rightMargin: used.visible || arrow.active ? 0 : 8
            spacing: 0
            Label {
                Layout.fillWidth: true
                text: row.job ? row.item.title : row.item.name
                textFormat: Text.PlainText
                color: row.selected || row.hovered ? Theme.t1 : Theme.t2
                font.pixelSize: row.job ? Theme.small : Theme.px(13)
                elide: Text.ElideRight
            }
            Label {
                Layout.fillWidth: true
                visible: !row.job
                text: row.job ? "" : row.item.line
                textFormat: Text.PlainText
                color: row.item.mark === "asks" ? Theme.warn : Theme.t3
                font.pixelSize: Theme.px(11)
                elide: Text.ElideRight
            }
        }
        Label {
            id: used
            visible: !row.job && text !== ""
            Layout.rightMargin: 8
            text: row.item.used ?? ""
            color: Theme.t3
            font.pixelSize: Theme.px(11)
            font.features: ({ "tnum": 1 })
            HoverHandler { id: overUsed }
            ToolTip.visible: overUsed.hovered
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: "Used in the last seven days"
        }
        Loader {
            id: arrow
            Layout.rightMargin: 4
            active: !!row.item.helpers
            visible: active
            sourceComponent: HelpersArrow {
                said: row.item.helpers ?? ""
                open: row.item.unfolded === true
                onClicked: row.foldHelpers()
            }
        }
    }
}
