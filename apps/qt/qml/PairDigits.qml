import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "pairing.mjs" as P

// The six digits that a device asking to pair shows too, for the person to compare. Buttons given to it stand at its right,
// or under the digits where there is no room.
Rectangle {
    id: digits
    property string code: ""
    default property alias buttons: answers.data
    readonly property bool alone: answers.children.length === 0
    implicitHeight: parts.implicitHeight + 16
    radius: Theme.radius(8)
    color: Theme.l2
    GridLayout {
        id: parts
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.margins: 12
        anchors.verticalCenter: parent.verticalCenter
        columns: words.implicitWidth + columnSpacing + answers.implicitWidth > width ? 1 : 2
        columnSpacing: 16
        rowSpacing: 8
        ColumnLayout {
            id: words
            Layout.alignment: digits.alone ? Qt.AlignHCenter : Qt.AlignLeft
            spacing: 2
            Label {
                Layout.alignment: digits.alone ? Qt.AlignHCenter : Qt.AlignLeft
                text: "It should show the same digits:"
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
            Label {
                Layout.alignment: digits.alone ? Qt.AlignHCenter : Qt.AlignLeft
                text: P.digits(digits.code)
                color: Theme.t1
                font.pixelSize: Theme.px(30)
                font.weight: Font.Medium
                font.letterSpacing: 2
            }
        }
        RowLayout {
            id: answers
            visible: !digits.alone
            Layout.alignment: Qt.AlignRight
            spacing: 8
        }
    }
}
