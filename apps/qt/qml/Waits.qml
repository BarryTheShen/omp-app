pragma Singleton
import QtQuick
import app.omp.desktop

/** Who is told how long the person waited (`WaitProbe`) and what moved by itself under their eyes: the app's log and the
 *  server, through a session of its own. */
QtObject {
    readonly property Session teller: Session {}

    function note(name, ms, screen) {
        teller.noteWait(name, ms, screen)
    }
    /** `name` went `px` pixels by itself. */
    function jumped(name, px, screen) {
        teller.noteJump(name, px, screen)
    }
}
