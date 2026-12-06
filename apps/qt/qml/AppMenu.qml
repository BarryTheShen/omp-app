import QtQuick
import QtQuick.Controls

// A menu as the web app's dropdown (`components/ui/dropdown-menu.tsx`): the popover surface, 8 px corners, 4 px inside,
// a ring of the text colour at a tenth, at least 128 px wide and as wide as its widest item. Its items are `AppMenuItem`s.
Menu {
    id: menu
    padding: 4
    /** As wide as its widest item when it opens (a menu that sets its own width turns this off). */
    property bool autoWidth: true
    function widest() {
        let most = 0
        for (let i = 0; i < count; i++) {
            const item = itemAt(i)
            if (item) most = Math.max(most, item.implicitWidth)
        }
        return most
    }
    onAboutToShow: if (autoWidth) width = Math.max(128, widest() + leftPadding + rightPadding)
    background: Rectangle {
        implicitWidth: 128
        radius: Theme.radius(8)
        color: Theme.pop
        border.color: Theme.faded(Theme.t1, 0.1)
    }
}
