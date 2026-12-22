import QtQuick

/**
 * Reads an entry of the chat's file whole once what the window left out of it is opened (thinking, a long notice):
 * `cut` is the entry's id, empty once it is whole. A read the link lost is asked again when the row is drawn anew.
 */
QtObject {
    property string cut: ""
    property bool open: false
    property var session
    readonly property bool reading: open && cut !== ""

    function read() {
        if (reading && session) session.readEntry(cut)
    }
    onReadingChanged: read()
    Component.onCompleted: read()
}
