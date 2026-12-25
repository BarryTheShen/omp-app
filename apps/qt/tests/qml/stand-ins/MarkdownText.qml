import QtQuick

// The text as it is, without the app's Markdown.
Text {
    property string markdown: ""
    property real fontSize: 13
    property var knownIds: null
    property string folder: ""
    property var session: null
    signal openThread(string id)
    signal said(string text)
    text: markdown
    wrapMode: Text.Wrap
}
