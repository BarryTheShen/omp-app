import QtQuick
import QtQuick.Controls
import app.omp.desktop

// A tick box with its words beside it (`CheckMark`), a row 44 px high, so a finger finds it.
CheckBox {
    id: box
    implicitHeight: 44
    leftPadding: 24
    font.pixelSize: Theme.body
    contentItem: Label {
        text: box.text
        color: Theme.t1
        font.pixelSize: Theme.body
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
    }
    indicator: CheckMark { y: (box.height - height) / 2; ticked: box.checked; keyed: box.visualFocus }
}
