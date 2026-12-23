import QtQuick

// The box of a tick, as the web's (`components/ui/checkbox.tsx`): 16 px, 4 px corners, the accent's fill and a white tick
// when ticked, the input line's border when not.
Rectangle {
    property bool ticked: false
    /** The keys are on it. */
    property bool keyed: false
    implicitWidth: 16
    implicitHeight: 16
    radius: Theme.radius(4)
    color: ticked ? Theme.accentFill : Theme.dark ? Theme.alpha(Theme.l3, 0.3) : "transparent"
    border.color: ticked ? Theme.accentFill : keyed ? Theme.accent : Theme.over(color, Theme.l3)
    Icon { anchors.centerIn: parent; visible: parent.ticked; shape: "check"; size: 14; color: "#ffffff" }
}
