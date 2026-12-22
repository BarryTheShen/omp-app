import QtQuick
import QtQuick.Controls

// The line between an `AppMenu`'s groups, as the web's `DropdownMenuSeparator`: across the menu, 4 px above and below.
MenuSeparator {
    leftPadding: 0
    rightPadding: 0
    topPadding: 4
    bottomPadding: 4
    contentItem: Rectangle { implicitHeight: 1; color: Theme.l2 }
}
