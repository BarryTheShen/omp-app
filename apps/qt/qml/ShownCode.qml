import QtQuick

// A code for a new device to scan, for as long as its page shows it (`on`), as the web's `useShownCode.ts`: it asks each
// second how the code stands, which also keeps it alive at the server, has a new one made as one runs out, and takes it
// back once it is not shown any more.
QtObject {
    id: shown
    required property PortCalls calls
    property bool on: false
    /** What stands there: "making", "failed" (its `message`), "shown" (its `link`), or what the server says came of it. */
    property var now: ({ state: "making" })
    /** The codes made by themselves one after the other, two minutes each; then it waits for a press. */
    readonly property int byItself: 5
    property int made: 0
    /** The code this page may ask about and answer for; "" for none. */
    property string held: ""
    /** Counts what makes an answer still on its way too late. */
    property int turn: 0

    onOnChanged: if (on) another(); else takeBack()
    Component.onDestruction: on = false

    function another() {
        made = 0
        now = { state: "making" }
        make()
    }
    function make() {
        takeBack()
        made += 1
        const mine = turn
        calls.call("A0.devices", "showCode", {}, (code) => {
            if (mine !== shown.turn) return shown.hide(code.id)
            shown.held = code.id
            shown.now = { state: "shown", link: code.link }
            shown.next.restart()
        }, (why) => { if (mine === shown.turn) shown.now = { state: "failed", message: why } })
    }
    function takeBack() {
        turn += 1
        next.stop()
        if (held !== "") hide(held)
        held = ""
    }
    function hide(id) { calls.call("A0.devices", "hideCode", { id: id }, () => {}, () => {}) }
    function ask() {
        const mine = turn
        calls.call("A0.devices", "shownCode", { id: held }, (answer) => {
            if (mine !== shown.turn) return
            if (answer.state === "over" && shown.made < shown.byItself) {
                // The picture of the last one stands until the next is there; a device that asked is gone.
                if (shown.now.state !== "shown") shown.now = { state: "making" }
                return shown.make()
            }
            if (answer.state !== "shown") shown.now = answer
            if (answer.state === "shown" || answer.state === "asks") shown.next.restart()
        // Lost with the line, it is asked again; the code may be over by then.
        }, () => { if (mine === shown.turn) shown.next.restart() })
    }
    /** Lets in or turns down the device that scanned it: it shows at the press. */
    function answer(allow) {
        if (now.state !== "asks") return
        const { requestId, name } = now
        next.stop()
        turn += 1
        const mine = turn
        now = { state: allow ? "allowed" : "denied", name: name }
        calls.call("A0.devices", "answerCode", { id: held, requestId: requestId, allow: allow },
            (came) => { if (mine === shown.turn) shown.now = came },
            (why) => { if (mine === shown.turn) shown.now = { state: "failed", message: why } })
    }
    readonly property Timer next: Timer { interval: 1000; onTriggered: shown.ask() }
}
