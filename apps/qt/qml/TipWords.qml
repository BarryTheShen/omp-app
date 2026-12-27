import QtQuick

// A tooltip's words: 12 px in the page's colour on the text's.
Text {
    required property var tip
    text: tip !== null ? tip.text : ""
    textFormat: Text.PlainText
    color: Theme.panel
    font.family: Theme.sans
    font.pixelSize: Theme.small
    wrapMode: Text.Wrap
}
