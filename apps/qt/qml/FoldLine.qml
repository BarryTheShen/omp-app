import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// The line a part of a page is behind, closed until it is pressed (the web's `Fold.tsx`): its title, what it says of the
// part, and what the part holds in a word or two (the theme in use, how many settings). Whoever has it opens and shows
// the part at a click.
AbstractButton {
    id: fold
    property string words: ""
    property string aside: ""
    property bool open: false
    // `-mx-2`: its fill reaches 8 px past the page's words, which stay in line.
    leftInset: -8
    rightInset: -8
    padding: 0
    topPadding: 8
    bottomPadding: 8
    implicitHeight: Math.max(44, contentItem.implicitHeight + 16)
    focusPolicy: Qt.StrongFocus
    Keys.onReturnPressed: click()
    Keys.onEnterPressed: click()
    Accessible.role: Accessible.Button
    Accessible.name: text
    Accessible.description: aside
    Accessible.checkable: true
    Accessible.checked: open
    contentItem: RowLayout {
        spacing: 12
        Icon {
            shape: "chevron-right"
            size: 16
            color: Theme.t3
            rotation: fold.open ? 90 : 0
            Behavior on rotation { NumberAnimation { duration: 150 } }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { Layout.fillWidth: true; text: fold.text; color: Theme.t1; font.pixelSize: Theme.body; elide: Text.ElideRight }
            Label {
                Layout.fillWidth: true
                visible: fold.words !== ""
                text: fold.words
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        Label { text: fold.aside; color: Theme.t2; font.pixelSize: Theme.small }
    }
    background: Rectangle {
        radius: Theme.radius(6)
        color: fold.hovered ? Theme.l1 : "transparent"
        border.width: fold.visualFocus ? 2 : 0
        border.color: Theme.accent
    }
}
