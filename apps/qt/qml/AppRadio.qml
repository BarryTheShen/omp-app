import QtQuick
import QtQuick.Controls
import app.omp.desktop

// A choice of a group with its words beside it (`RadioMark`), a row 44 px high, so a finger finds it.
RadioButton {
    id: radio
    implicitHeight: 44
    leftPadding: 26
    font.pixelSize: Theme.body
    contentItem: Label {
        text: radio.text
        color: Theme.t1
        font.pixelSize: Theme.body
        verticalAlignment: Text.AlignVCenter
        wrapMode: Text.Wrap
    }
    indicator: RadioMark { y: (radio.height - height) / 2; chosen: radio.checked; keyed: radio.visualFocus }
}
