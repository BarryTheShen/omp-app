import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// One of the app's own settings (the web's `Line.tsx`): its name, what it does, and its control beside them. Less than
// 32rem wide, the words run under the name and the control, over the whole width, as in omp's rows.
Item {
    id: line
    property string title: ""
    property string words: ""
    property int wordsFormat: Text.AutoText
    /** With a line under it, the last of its section. */
    property bool ruled: false
    default property alias control: side.data
    readonly property bool narrow: width < 512 * Theme.rem
    readonly property real beside: width - (side.width > 0 ? side.width + 16 : 0)
    readonly property real head: narrow ? Math.max(name.height, side.height) : name.height
    readonly property real told: head + 2 + about.height
    readonly property real tall: narrow ? told : Math.max(told, side.height)
    Layout.fillWidth: true
    implicitHeight: 24 + tall + (ruled ? 1 : 0)
    Label {
        id: name
        y: 12 + (line.narrow ? (line.head - height) / 2 : (line.tall - line.told) / 2)
        width: line.beside
        text: line.title
        textFormat: Text.PlainText
        color: Theme.t1
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
    }
    Label {
        id: about
        y: 12 + (line.narrow ? 0 : (line.tall - line.told) / 2) + line.head + 2
        width: line.narrow ? line.width : line.beside
        text: line.words
        textFormat: line.wordsFormat
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    RowLayout {
        id: side
        x: line.width - width
        y: 12 + (line.narrow ? (line.head - height) / 2 : (line.tall - height) / 2)
        spacing: 8
    }
    Rectangle { visible: line.ruled; y: line.height - 1; width: line.width; height: 1; color: Theme.l1 }
}
