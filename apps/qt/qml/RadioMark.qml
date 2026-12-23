import QtQuick

// The ring of a choice, as the web's (`components/ui/radio-group.tsx`): 16 px, the accent's fill with a white dot when
// chosen, the input line's ring when not.
Rectangle {
    property bool chosen: false
    /** The keys are on it. */
    property bool keyed: false
    implicitWidth: 16
    implicitHeight: 16
    radius: 8
    color: chosen ? Theme.accentFill : Theme.dark ? Theme.alpha(Theme.l3, 0.3) : "transparent"
    border.color: chosen ? Theme.accentFill : keyed ? Theme.accent : Theme.over(color, Theme.l3)
    Rectangle { visible: parent.chosen; anchors.centerIn: parent; width: 8; height: 8; radius: 4; color: "#ffffff" }
}
