pragma Singleton
import QtQuick

// What waits a moment and then happens (`setTimeout` and `clearTimeout`, which Qt's engine has none of), for as long as
// the app runs: an answer that can be taken back for five seconds goes also when its window is closed before.
QtObject {
    id: later
    readonly property Component clock: Component {
        Timer {
            property var act
            onTriggered: act()
        }
    }
    function start(ms, act) {
        const wait = { clock: null }
        wait.clock = clock.createObject(later, { interval: ms, act: () => { later.stop(wait); act() } })
        wait.clock.start()
        return wait
    }
    function stop(wait) {
        if (wait.clock === null) return
        wait.clock.stop()
        wait.clock.destroy()
        wait.clock = null
    }
}
