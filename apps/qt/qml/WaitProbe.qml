import QtQuick
import QtQuick.Window

/**
 * Times something the person sees waiting (a panel's "Reading…", a list not there yet): from when it shows waiting until
 * its content is there, or until they leave it first (`<name> (left)`), as the web's `useWaitProbe` (`perf/waits.ts`).
 * It sits inside the words that say so and counts only while those show, in a window that is not put away. The owner:
 * "Probes should always exist for all kinds of real user feedback for delay and stuff" (2026-12-20).
 */
Item {
    id: probe
    // Never drawn, so a layout gives it no room; its parent's showing is what counts.
    visible: false
    /** What is waited for, by the web's name for it (`usage: this chat`). */
    property string name
    property string screen: ""
    /** Its content is not here yet. */
    property bool waiting: true
    readonly property bool seen: waiting && parent !== null && parent.visible
        && Window.visibility !== Window.Hidden && Window.visibility !== Window.Minimized
    /** When it began to show waiting and when it stopped, by the clock; 0 for not. */
    property double since: 0
    property double until: 0
    /** One left sooner than this (a panel passed through) says nothing. */
    readonly property int leftQuietly: 500

    function tell(left) {
        const ms = until - since
        since = 0
        if (left && ms < leftQuietly) return
        Waits.note(left ? name + " (left)" : name, ms, screen)
    }
    // The content's coming hides the words and ends the wait in either order: both are in once this runs.
    function settle() {
        if (!seen && since > 0) tell(waiting)
    }
    onSeenChanged: {
        if (!seen) {
            until = Date.now()
            Qt.callLater(settle)
        } else if (since === 0) since = Date.now()
    }
    Component.onCompleted: if (seen) since = Date.now()
    Component.onDestruction: {
        if (since === 0) return
        if (seen) until = Date.now()
        tell(true)
    }
}
