pragma Singleton
import QtQuick

// The kept boxes, with nobody to keep them: what a round of questions writes in them is there while the test runs; a
// card's own value never is. A window's session, where a test gives one.
QtObject {
    property var session: null
    property var texts: ({})
    property var places: ({})
    signal changed(string key, string before, string next)
    function text(key) { return texts[key] ?? "" }
    function hold(key, text) { texts[key] = text }
    function keep(key, text) { texts[key] = text }
    function value(key) { return undefined }
    function keepValue(key, value) {}
    function show(key) { places[key] = (places[key] ?? 0) + 1 }
    function leave(key) { places[key] -= 1 }
}
