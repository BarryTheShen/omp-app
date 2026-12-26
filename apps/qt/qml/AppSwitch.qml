import QtQuick
import QtQuick.Controls

// An on/off switch as the web's (`components/ui/switch.tsx`): 32 by 18.4 px, round, the accent fill while on, the input
// line's colour while off; its 16 px knob white while on, the text colour while off, sliding over in 0.15 s.
//
// A press turns the Switch itself, whatever `checked` is bound to: one whose value is kept elsewhere gives it as `on`,
// and shows it again after `follow()` (it was not saved), or by itself once `enabled` is back (off while it saved).
Switch {
    id: control
    /** The kept value; none for a switch that only sets something here. */
    property var on: undefined
    checked: on === true
    function follow() {
        if (on !== undefined) checked = Qt.binding(() => control.on === true)
    }
    onEnabledChanged: if (enabled) follow()
    implicitWidth: 32
    implicitHeight: 18
    padding: 0
    opacity: enabled ? 1 : 0.5
    indicator: Rectangle {
        implicitWidth: 32
        implicitHeight: 18.4
        x: 0
        y: (control.height - height) / 2
        radius: height / 2
        color: control.checked ? Theme.accentFill : Theme.dark ? Theme.alpha(Theme.l3, 0.8) : Theme.l3
        border.color: control.visualFocus ? Theme.accent : "transparent"
        Rectangle {
            width: 16
            height: 16
            radius: 8
            y: (parent.height - height) / 2
            x: control.checked ? parent.width - width - 1.2 : 1.2
            color: !Theme.dark ? Theme.panel : control.checked ? "#ffffff" : Theme.t1
            Behavior on x { NumberAnimation { duration: 150 } }
        }
    }
    contentItem: null
}
