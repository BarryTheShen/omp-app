import QtQuick

// A thread's place, without the thread.
FocusScope {
    required property var bench
    property string threadId: ""
    property string backTo: ""
    objectName: "thread-view"
}
