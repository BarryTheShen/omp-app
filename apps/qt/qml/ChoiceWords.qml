import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// The words of a choice, as the web's (`OptionText`): what it is, "Recommended" after it, and a smaller line or two under.
ColumnLayout {
    id: words
    property string label: ""
    property string why: ""
    property string detail: ""
    property bool recommended: false
    spacing: 0
    Flow {
        Layout.fillWidth: true
        spacing: 8
        Label {
            width: Math.min(Math.ceil(implicitWidth), parent.width)
            height: Math.max(Theme.px(18), implicitHeight)
            verticalAlignment: Text.AlignVCenter
            text: words.label
            textFormat: Text.PlainText
            color: Theme.t1
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
        }
        Label {
            visible: words.recommended
            height: Theme.px(18)
            verticalAlignment: Text.AlignVCenter
            leftPadding: 6
            rightPadding: 6
            text: "Recommended"
            color: Theme.accentInk
            font.pixelSize: Theme.px(11)
            background: Rectangle { radius: Theme.radius(4); color: Theme.l2 }
        }
    }
    component Line: Label {
        Layout.fillWidth: true
        visible: text !== ""
        textFormat: Text.PlainText
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Line { text: words.why; color: Theme.t2 }
    Line { text: words.detail; color: Theme.t3 }
}
