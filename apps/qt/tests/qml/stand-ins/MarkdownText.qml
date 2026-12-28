import QtQuick

// The text as it is, without the app's Markdown.
Text {
    property string markdown: ""
    property real fontSize: 13
    property var knownIds: null
    property string folder: ""
    property var session: null
    property string from: ""
    property bool readOnly: false
    property bool programs: true
    property int formats: 0
    property bool gradual: false
    property real leading: 1.55
    property int weight: Font.Normal
    signal openThread(string id)
    signal anchorAt(var item, real y)
    signal said(string text)
    text: markdown
    wrapMode: Text.Wrap
}
