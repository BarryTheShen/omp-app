import QtQuick

// The surface of what opens over the page, as the web's dialogs, menus and popovers (`bg-popover`, a hairline of the
// text colour at 10 %).
Rectangle {
    radius: Theme.radius(12)
    color: Theme.pop
    border.color: Theme.faded(Theme.t1, 0.1)
    PressStop {}
}
