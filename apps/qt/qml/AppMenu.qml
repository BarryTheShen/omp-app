import QtQuick
import QtQuick.Controls

// A menu as the web app's dropdown (`components/ui/dropdown-menu.tsx`): the popover surface, 8 px corners, 4 px inside,
// a ring of the text colour at a tenth, at least 128 px wide and as wide as its widest item. Its items are `AppMenuItem`s.
Menu {
    id: menu
    padding: 4
    background: Rectangle {
        implicitWidth: 128
        radius: Theme.radius(8)
        color: Theme.pop
        border.color: Theme.faded(Theme.t1, 0.1)
    }
}
