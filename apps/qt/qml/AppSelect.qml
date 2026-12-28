import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A menu of choices as the web's `Select` (`components/ui/select.tsx`): a 28 px trigger (`size="sm"`; 32 with `large`)
// with a border of the input line, no fill, 10 px of room before the words and 8 after the chevron (16 px, t3), 8 px
// corners; its list on the popover surface (8 px corners, the ring, 4 px inside), each choice 26 px with a check at its
// right when it is the one chosen. Takes a list of words, or of objects with `textRole`.
ComboBox {
    id: picker
    property bool large: false
    /** What it says with none of its choices picked is a value too, not a hint. */
    property bool told: false
    implicitHeight: large ? 32 : 28
    implicitWidth: Math.max(144, implicitContentWidth + leftPadding + rightPadding)
    font.pixelSize: Theme.body
    leftPadding: 11
    rightPadding: 9 + 16 + 6
    opacity: enabled ? 1 : 0.5
    contentItem: Label {
        text: picker.displayText
        color: picker.currentIndex < 0 && !picker.told ? Theme.t3 : Theme.t1
        font: picker.font
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
    }
    indicator: Icon {
        x: picker.width - width - 9
        y: (picker.height - height) / 2
        shape: "chevron-down"
        size: 16
        color: Theme.t3
    }
    background: Rectangle {
        radius: Theme.radius(8)
        color: "transparent"
        border.width: picker.visualFocus ? 2 : 1
        border.color: picker.visualFocus || picker.popup.visible ? Theme.faded(Theme.accent, 0.7) : Theme.l3
    }
    delegate: ItemDelegate {
        id: choice
        required property int index
        required property var modelData
        width: ListView.view ? ListView.view.width : picker.width
        implicitHeight: 26
        leftPadding: 6
        rightPadding: 32
        highlighted: picker.highlightedIndex === index
        contentItem: Label {
            text: typeof choice.modelData === "object" && choice.modelData !== null && picker.textRole !== "" ? choice.modelData[picker.textRole] : choice.modelData
            color: Theme.t1
            font.pixelSize: Theme.body
            elide: Text.ElideRight
            verticalAlignment: Text.AlignVCenter
        }
        Icon {
            visible: picker.currentIndex === choice.index
            anchors.right: parent.right
            anchors.rightMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            shape: "check"
            size: 16
            color: Theme.t1
        }
        background: Rectangle { radius: Theme.radius(6); color: choice.highlighted ? Theme.l1 : "transparent" }
    }
    popup.padding: 4
    popup.width: Math.max(picker.width, 144)
    // The style's popup is as tall as its list alone, so the 4 px of padding cut the last choice: room for both.
    popup.height: Math.min(popup.contentItem.implicitHeight + popup.topPadding + popup.bottomPadding,
        picker.Window.height - popup.topMargin - popup.bottomMargin)
    popup.background: PopSurface { radius: Theme.radius(8) }
    // The list itself, as the style would make it but without the Basic style's square frame inside the rounded one.
    popup.contentItem: ListView {
        SmoothScroll {}
        clip: true
        implicitHeight: contentHeight
        model: picker.popup.visible ? picker.delegateModel : null
        currentIndex: picker.highlightedIndex
        highlightMoveDuration: 0
        ScrollIndicator.vertical: ScrollIndicator {}
    }
}
