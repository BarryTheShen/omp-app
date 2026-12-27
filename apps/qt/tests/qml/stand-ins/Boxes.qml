pragma Singleton
import QtQuick

// The kept boxes, always empty here: a window's session, where a test gives one.
QtObject {
    property var session: null
    signal changed(string key, string before, string next)
    function text(key) { return "" }
    function value(key) { return undefined }
    function keepValue(key, value) {}
    function show(key) {}
    function leave(key) {}
}
