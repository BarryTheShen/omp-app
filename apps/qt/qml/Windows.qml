pragma Singleton
import QtQuick
import Qt.labs.platform as Platform

// The app's windows and what belongs to all of them.
//
// The windows made after the first, as the web app's "New app window" (Ctrl+Shift+N, `omp-desktop --new-window`):
// each is the app's whole window with its own link to the server. They are kept here, so nothing collects them while
// they are open; a window closed is let go. Closing the last window quits the app.
//
// Agent access's icon in the top bar while it is on at this computer, as the Tauri tray (`access.rs`): red, its line
// the time left (also its tooltip), and its menu Show the app, Extend 1 h, Allow sudo for 30 min and Turn off, which go
// to this computer's agent through the window that last told the line (`actor`). The desktop shows it through its
// status notifier host (GNOME's AppIndicator extension, KDE's tray).
QtObject {
    property var open: []
    /** "Agent access on · 1 h 42 min left", empty while access is off. */
    property string trayText: ""
    /** The window whose session acts for the tray's menu. */
    property var actor: null

    function make() {
        const component = Qt.createComponent("main.qml")
        if (component.status !== Component.Ready) {
            console.warn("omp-desktop: no new window: " + component.errorString())
            return
        }
        const window = component.createObject(null, { another: true })
        open = open.concat([window])
        window.closing.connect(() => {
            open = open.filter((each) => each !== window)
            Qt.callLater(() => window.destroy())
        })
        window.show()
        window.raise()
        window.requestActivate()
    }

    /** Shows `old`'s place in a new window and closes `old`, letting its server go: the window moved to another server, and
     *  the new one shows that server fresh, as the web's window loads the other server's page. */
    function reopen(old) {
        const component = Qt.createComponent("main.qml")
        if (component.status !== Component.Ready) {
            console.warn("omp-desktop: no new window: " + component.errorString())
            return
        }
        const window = component.createObject(null, { x: old.x, y: old.y, width: old.width, height: old.height, another: old.another })
        open = open.concat([window])
        window.closing.connect(() => {
            open = open.filter((each) => each !== window)
            Qt.callLater(() => window.destroy())
        })
        if (old.visibility === Window.Maximized) window.showMaximized()
        else window.show()
        window.raise()
        window.requestActivate()
        if (actor === old) actor = window
        old.appSession.leave()
        old.close()
    }

    function showActor() {
        if (actor === null) return
        actor.show()
        actor.raise()
        actor.requestActivate()
    }

    readonly property Platform.SystemTrayIcon tray: Platform.SystemTrayIcon {
        visible: trayText !== ""
        icon.source: Qt.resolvedUrl("icons/access-on.png")
        menu: Platform.Menu {
            Platform.MenuItem { text: trayText; enabled: false }
            Platform.MenuItem { text: "Show the app"; onTriggered: showActor() }
            Platform.MenuItem { text: "Extend 1 h"; onTriggered: if (actor !== null) actor.appSession.accessTrayAct("extend") }
            Platform.MenuItem { text: "Allow sudo for 30 min"; onTriggered: if (actor !== null) actor.appSession.accessTrayAct("sudo") }
            Platform.MenuItem { text: "Turn off"; onTriggered: if (actor !== null) actor.appSession.accessTrayAct("off") }
        }
    }
}
