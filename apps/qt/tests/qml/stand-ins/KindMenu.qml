import QtQuick

// The menu of a thread's kinds: what a row needs of it to load.
Item {
    property string kind: ""
    property var bench: null
    signal picked(string kind)
    signal aboutToShow
    signal closed
    function under(button, right) {}
}
