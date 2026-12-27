import QtQuick

// On the surface of what lies over the page: a press there goes no further. A row or a card that only a `TapHandler` takes
// leaves the press to the handlers behind it as well, so a style picked in the settings opened the picture that lay under
// it in the chat (2026-12-27). This one takes it before them; what is on the surface has had it by then.
TapHandler {
    acceptedButtons: Qt.AllButtons
    gesturePolicy: TapHandler.ReleaseWithinBounds
}
