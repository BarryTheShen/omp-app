import QtQuick
import QtQuick.Controls

// A menu as the web app's dropdown (`components/ui/dropdown-menu.tsx`): the popover surface, 8 px corners, 4 px inside,
// a ring of the text colour at a tenth, at least 128 px wide and as wide as its widest item. Its items are `AppMenuItem`s.
Menu {
    id: menu
    padding: 4
    /** As wide as its widest item when it opens (a menu that sets its own width turns this off). */
    property bool autoWidth: true
    /** At least this wide (the web's `min-w-…`). */
    property real least: 128
    function widest() {
        let most = 0
        for (let i = 0; i < count; i++) {
            const item = itemAt(i)
            if (item) most = Math.max(most, item.implicitWidth)
        }
        return most
    }
    function fit() {
        if (autoWidth) width = Math.max(least, widest() + leftPadding + rightPadding)
    }
    /** Opens it 4 px under its button, from the button's left edge, or up to its right one (`end`). */
    function under(button, end) {
        fit()
        popup(button, end === true ? button.width - width : 0, button.height + 4)
    }
    onAboutToShow: fit()
    // Items made as it opens know their width only now.
    onOpened: fit()
    background: Rectangle {
        implicitWidth: 128
        radius: Theme.radius(8)
        color: Theme.pop
        border.color: Theme.faded(Theme.t1, 0.1)
    }
}
