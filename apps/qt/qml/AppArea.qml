import QtQuick
import QtQuick.Controls

// A text area as the web's (`components/ui/textarea.tsx`): 8 px corners, a border of the input line (the accent's while
// it has the keys), 10 by 8 px inside its line, 13 px text.
TextArea {
    id: area
    /** The line around it while it has not the keys. */
    property color line: Theme.l3
    /** The most characters it takes; 0 for as many as there are. */
    property int most: 0
    onTextChanged: if (most > 0 && length > most) remove(most, length)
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
    background: FieldFace { keyed: area.activeFocus; line: area.line }
}
