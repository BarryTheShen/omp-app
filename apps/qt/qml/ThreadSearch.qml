import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "threads.mjs" as T

// Workbench's search, the side panel's and the dashboard's alike (`WorkbenchSearch.tsx`): words, and filters typed among
// them (`is:waiting`, `kind:bug`, `tag:ios`), which the Filter menu writes too.
RowLayout {
    id: search
    property string text: ""
    /** The threads whose tags the menu offers. */
    property var threads: []
    readonly property bool typing: field.activeFocus
    signal edited(string text)
    function focusText() { field.forceActiveFocus() }
    function toggle(filter) { edited(T.toggleFilter(text, filter)) }
    spacing: 4

    TextField {
        id: field
        Layout.fillWidth: true
        implicitHeight: 32
        text: search.text
        placeholderText: "Search, or kind:bug tag:ios"
        Accessible.name: "Search threads"
        color: Theme.t1
        placeholderTextColor: Theme.t3
        selectionColor: Theme.accentFill
        font.pixelSize: Theme.px(13)
        leftPadding: 28
        rightPadding: 28
        background: Rectangle { implicitHeight: 32; radius: Theme.radius(6); color: "transparent"; border.color: field.activeFocus ? Theme.accent : Theme.l3 }
        Icon {
            anchors.left: parent.left
            anchors.leftMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            shape: "search"
            size: 14
            color: Theme.t3
        }
        onTextEdited: search.edited(text)
        Keys.onEscapePressed: (event) => {
            if (text === "") { event.accepted = false; return }
            event.accepted = true
            search.edited("")
        }
        ToolButton {
            id: clear
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            visible: search.text !== ""
            implicitWidth: 22
            implicitHeight: 22
            Accessible.name: "Clear the search"
            onClicked: search.edited("")
            background: Rectangle { radius: Theme.radius(5); color: clear.hovered ? Theme.l1 : "transparent" }
            contentItem: Item {
                Icon { anchors.centerIn: parent; shape: "x"; size: 14; color: clear.hovered ? Theme.t1 : Theme.t3 }
            }
        }
    }
    PanelButton {
        id: filterButton
        shape: "list-filter"
        tip: "Filter"
        outlined: true
        // Made with its first opening, as a chat row's menu: made with the panel, in parts, its kinds came out of order.
        property var menu: null
        onClicked: {
            if (menu === null) menu = filterMenu.createObject(filterButton)
            menu.under(filterButton, true)
        }
        Component {
            id: filterMenu
            AppMenu {
                autoWidth: false
                width: 208
                AppMenuItem {
                    text: "Waiting on me"
                    checkable: true
                    checked: T.hasFilter(search.text, "is:waiting")
                    onTriggered: search.toggle("is:waiting")
                }
                AppMenuLine {}
                AppMenuTitle { text: "Kind" }
                Repeater {
                    model: [["bug", "Bug"], ["feature", "Feature"], ["task", "Task"], ["question", "Question"], ["new", "New (not sorted)"]]
                    AppMenuItem {
                        required property var modelData
                        text: modelData[1]
                        checkable: true
                        checked: T.hasFilter(search.text, "kind:" + modelData[0])
                        onTriggered: search.toggle("kind:" + modelData[0])
                    }
                }
                AppMenuLine {}
                AppMenuTitle { text: "Tags" }
                AppMenuTitle {
                    text: "No tags yet: add one in a thread."
                    font.weight: Font.Normal
                    visible: T.tagsInUse(search.threads).length === 0
                    height: visible ? implicitHeight : 0
                }
                Repeater {
                    model: T.tagsInUse(search.threads)
                    AppMenuItem {
                        required property string modelData
                        text: "#" + modelData
                        checkable: true
                        checked: T.hasFilter(search.text, "tag:" + modelData)
                        onTriggered: search.toggle("tag:" + modelData)
                    }
                }
            }
        }
    }
}
