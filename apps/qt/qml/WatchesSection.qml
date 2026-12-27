import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "pressed.mjs" as Pressed
import "watches.mjs" as W

// Settings → App → Watches, as the web's `WatchesSection.tsx`: the programs the server keeps running for its chats, each with
// what it is for and what it does now, and a way to stop it. A server without watches has none to show.
ColumnLayout {
    id: section
    objectName: "watches"
    /** Holds the server's list as it was last read (`said`; null until then), past this line's being scrolled away. */
    required property QtObject last
    readonly property var said: last.said
    readonly property var gone: Pressed.pressesOf(session.presses, "watches").map((press) => press.on)
    readonly property var watches: said === null ? [] : said.filter((watch) => !gone.includes(watch.name))
    readonly property bool there: session.serverCan.includes("host.watches")
    readonly property bool shows: there && (said !== null || unread !== "")
    /** Why they could not be read; "" once they could. */
    property string unread: ""
    /** Why the last one was not stopped. */
    property string problem: ""
    property double now: Date.now()
    signal threadWanted(string id)
    readonly property PortCalls calls: PortCalls {}
    function read() {
        if (there) calls.call("A0.watches", "list", {}, (answer) => { section.last.said = answer.watches; section.unread = "" },
                              (words) => section.unread = "They could not be read: " + words)
    }
    /** Out of the list from the press on; refused, it is back. */
    function stop(watch) {
        problem = ""
        calls.press({ kind: "watches", on: watch.name, makes: { gone: true }, steps: [["A0.watches", "stop", { name: watch.name }]],
                      read: ["A0.watches", "list", {}] },
            (answer) => { if (answer !== null) section.last.said = answer.watches },
            (words) => section.problem = "“" + watch.about + "” was not stopped: " + words)
    }
    // The page may be open before the app is connected.
    onThereChanged: read()
    Connections { target: session; function onWatchesChanged() { section.read() } }
    Timer { interval: 60000; repeat: true; running: section.visible; onTriggered: section.now = Date.now() }

    spacing: 0
    WaitProbe { name: "settings: watches"; screen: "settings"; waiting: section.there && section.said === null && section.unread === "" }
    Label {
        Layout.topMargin: 24
        text: "Watches"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: W.WATCHES.about
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Label {
        visible: section.said !== null && section.watches.length === 0
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        text: W.WATCHES.none
        color: Theme.t2
        font.pixelSize: Theme.body
    }
    KeyedRepeater {
        items: section.watches
        keyOf: (watch) => watch.name
        delegate: AppLine {
            id: line
            required property string json
            required property int index
            readonly property var watch: JSON.parse(json)
            readonly property string act: watch.over === null ? W.WATCHES.stop : W.WATCHES.remove
            title: watch.about
            words: W.watchWords(watch, section.now) + " · <span style=\"font-family:'" + Theme.mono + "'\">" + watch.name + "</span>"
            wordsFormat: Text.RichText
            ruled: index < section.watches.length - 1
            AppButton {
                visible: line.watch.thread !== null
                variant: "ghost"
                size: "sm"
                text: "Thread"
                Accessible.name: "Open the thread of " + line.watch.about
                onClicked: section.threadWanted(line.watch.thread)
            }
            AppButton {
                variant: "secondary"
                size: "sm"
                text: line.act
                Accessible.name: line.act + " " + line.watch.about
                onClicked: section.stop(line.watch)
            }
        }
    }
    Problem { Layout.fillWidth: true; Layout.bottomMargin: 8; text: section.problem !== "" ? section.problem : section.unread }
}
