pragma Singleton
import QtQuick

// Whether something in the app scrolls now (`SmoothScroll`), for what can wait until it has settled: drawing what a
// working chat says took a third of the window's time, so a thread scrolled beside it moved at ten frames a second (the
// owner's desktop app, 2026-12-22).
QtObject {
    property int moving: 0
    readonly property bool scrolling: moving > 0
    /** Every list's wheel (`SmoothScroll`), for one that lies in another. */
    readonly property var lists: []
    /** What scrolls sideways in a list (`SideScroll`). */
    readonly property var sides: []
}
