import QtQuick
import QtQuick.Controls

// A text area as the web's (`components/ui/textarea.tsx`): 8 px corners, a border of the input line (the accent's while
// it has the keys), 10 by 8 px inside its line, 13 px text.
TextArea {
    id: area
    leftPadding: 11
    rightPadding: 11
    topPadding: 9
    bottomPadding: 9
    wrapMode: TextEdit.Wrap
    color: Theme.t1
    placeholderTextColor: Theme.t3
    selectionColor: Theme.accentFill
    selectedTextColor: "#ffffff"
    font.pixelSize: Theme.body
    background: Rectangle {
        radius: Theme.radius(8)
        color: Theme.alpha(Theme.l3, 0.3)
        border.width: area.activeFocus ? 2 : 1
        border.color: area.activeFocus ? Theme.faded(Theme.accent, 0.6) : Theme.over(color, Theme.l3)
    }
}
