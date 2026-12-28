import QtQuick

// A transcript's place, without the transcript.
Item {
    required property var session
    property var filesSession: null
    property string chatFolder: ""
    property string threadIds: ""
    property bool readOnly: false
    property string beginning: ""
    property string placeOf: ""
    objectName: "transcript"
    signal openThread(string id)
    function showPlaceOf(id) { placeOf = id }
}
