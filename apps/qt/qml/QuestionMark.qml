import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T

// What a question that waits needs of you, as a small quiet pill: press it to say it needs something else (the web's
// `TypeMark.tsx`). None for a question with no type: it waits no more, or the server does not sort them.
AbstractButton {
    id: mark
    required property string type
    signal picked(string type)
    /** Made with its first opening, as a row's menu of kinds. */
    property var menu: null
    visible: type !== ""
    text: T.typeName(type)
    readonly property bool opened: menu !== null && menu.opened
    leftPadding: 9
    rightPadding: 9
    topPadding: 3
    bottomPadding: 3
    Accessible.name: "Needs of you: " + text
    ToolTip.visible: hovered && !opened
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: "What this needs of you"
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    onClicked: {
        if (menu === null) menu = types.createObject(mark)
        menu.under(mark, mark.mapToItem(null, 0, 0).x > Window.width / 2)
    }
    contentItem: RowLayout {
        spacing: 4
        Label { text: mark.text; color: mark.hovered || mark.opened ? Theme.t1 : Theme.t2; font.pixelSize: Theme.small }
        Icon { shape: "chevron-down"; size: 12; color: Theme.t3 }
    }
    background: Rectangle {
        radius: height / 2
        color: mark.hovered || mark.down || mark.opened ? Theme.l2 : "transparent"
        border.color: mark.visualFocus ? Theme.accent : Theme.l2
    }
    Component {
        id: types
        AppMenu {
            least: Theme.px(288)
            AppMenuTitle { text: "What this needs of you" }
            Repeater {
                model: T.QUESTION_TYPES
                AppMenuItem {
                    id: choice
                    required property var modelData
                    text: modelData.name
                    checkable: true
                    checked: mark.type === modelData.type
                    implicitHeight: words.implicitHeight + topPadding + bottomPadding
                    contentItem: Column {
                        id: words
                        Label { text: choice.modelData.name; color: Theme.t1; font.pixelSize: Theme.body }
                        Label { text: choice.modelData.says; color: Theme.t3; font.pixelSize: Theme.small }
                    }
                    onTriggered: {
                        // The press ticks it by itself; refused, the tick has to go back.
                        checked = Qt.binding(() => mark.type === modelData.type)
                        if (modelData.type !== mark.type) mark.picked(modelData.type)
                    }
                }
            }
        }
    }
}
