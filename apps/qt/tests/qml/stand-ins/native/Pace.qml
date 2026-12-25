pragma Singleton
import QtQuick

// The app's own (`cpp/pace.cpp`) builds what loads within the time given and lays a new row out at once. Here the test's
// window builds its rows between frames, and they need no laying out: they are plain rectangles.
QtObject {
    function build(item, ms) {}
    function room(item, ms) { return ms }
    function settle(item) {}
    function keptLook() { return "" }
    function addFace(file) {}
    function addText(text, more, all) {}
    function numbers(text, from, to) { return "" }
}
