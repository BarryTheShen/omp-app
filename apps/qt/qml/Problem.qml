import QtQuick

// Why something was not done, in the bad colour under what it is about; "" for nothing.
Label {
    visible: text !== ""
    textFormat: Text.PlainText
    color: Theme.bad
    font.pixelSize: Theme.small
    wrapMode: Text.Wrap
    Accessible.role: Accessible.AlertMessage
}
