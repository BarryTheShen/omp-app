import QtQuick

// The recorder without a microphone: its state, as `Recording` moves it from box to box.
Item {
    property var home: null
    property string place: ""
    property bool moved: false
    property var parts: null
    property string phase: "idle"
    property var unfinished: null
    property var tookUp: null
    function takeUp(kept) { tookUp = kept; place = kept.place; phase = "sending" }
    function start() { place = home.place; moved = false; phase = "recording" }
    function pause() { if (phase === "recording") phase = "paused" }
    function leave() { phase = "idle" }
}
