import QtQuick

/**
 * Reads an entry of the chat's file whole once what the window left out of it is opened (thinking, a long notice):
 * `cut` is the entry's id, empty once it is whole. A read the link lost is asked again once the chat is open over the next one.
 */
QtObject {
    id: whole
    property string cut: ""
    property bool open: false
    property var session
    readonly property bool reading: open && cut !== ""
    /** It could not be read. */
    property bool unread: false
    readonly property Connections told: Connections {
        target: whole.reading ? whole.session : null
        function onStepUnread(id) { if (id === whole.cut) whole.unread = true }
        function onChatOpened() { whole.read() }
    }

    function read() {
        unread = false
        if (reading && session) session.readEntry(cut)
    }
    onReadingChanged: read()
    Component.onCompleted: read()
}
