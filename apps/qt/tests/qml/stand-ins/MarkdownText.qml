import QtQuick

// The text as it is, without the app's Markdown.
Text {
    property string markdown: ""
    property real fontSize: 13
    text: markdown
    wrapMode: Text.Wrap
}
