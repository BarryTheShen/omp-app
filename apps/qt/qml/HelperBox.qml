import QtQuick
import QtQuick.Controls
import app.omp.desktop
import "helperlist.mjs" as Rows

// The box that writes to one helper alone (the web's `Box` of `agents/HelperView.tsx`): to one that works, and to one that
// has finished where a message wakes it. The words leave it at Send and come back if they did not go; what it holds stays
// while another place shows, and is kept on this computer over the end of the app (`boxes`).
Column {
    id: view
    required property var session
    /** Its chat and its id. */
    required property string chat
    required property string helper
    /** What it is called. */
    property string name: ""
    property bool running: false
    /** A message wakes one that has finished. */
    property bool wakes: false
    readonly property string key: chat + ":" + helper
    property var box: Rows.boxes.of(key)
    readonly property bool shown: running || wakes || box.draft !== ""
    readonly property bool sends: area.text.trim() !== "" && (running || wakes)
    onKeyChanged: open()

    function open() {
        Rows.boxes.open(key)
        take()
    }
    function take() {
        box = Rows.boxes.of(key)
        if (area.text !== box.draft) {
            area.text = box.draft
            area.cursorPosition = area.length
        }
    }
    function say(problem) { Rows.boxes.change(key, { problem: problem }) }
    function focusBox() { area.forceActiveFocus() }
    function send() {
        if (!sends) return
        const method = running ? "steer_subagent" : "wake_subagent"
        const at = { threadId: chat, method: method }
        const id = helper
        Rows.boxes.send(key, (message) => new Promise((sent, failed) => {
            calls.fresh("A0.chatSession", "request", Object.assign({ params: { subagentId: id, message: message } }, at),
                        () => sent(), (why) => failed(new Error(why)))
        }))
    }
    property var leave: null
    Component.onCompleted: {
        Rows.keepIn(Boxes)
        leave = Rows.boxes.subscribe(() => view.take())
        open()
    }
    Component.onDestruction: if (leave !== null) leave()
    PortCalls { id: calls }

    spacing: 4
    Label {
        objectName: "helper-problem"
        visible: text !== ""
        width: parent.width
        text: view.box.problem ?? ""
        textFormat: Text.PlainText
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
    Label {
        // Only once it takes a moment.
        property bool late: false
        visible: late && view.box.going.length > 0
        text: "Sending…"
        color: Theme.t3
        font.pixelSize: Theme.small
        Timer { interval: 500; running: view.box.going.length > 0; onTriggered: parent.late = true; onRunningChanged: if (!running && view.box.going.length === 0) parent.late = false }
    }
    Rectangle {
        visible: view.shown
        width: parent.width
        height: written.height + 10
        radius: Theme.radius(8)
        color: "transparent"
        border.color: area.activeFocus ? Theme.l3 : Theme.l2
        ScrollView {
            id: written
            x: 5
            y: 5
            width: parent.width - 10 - go.width - 4
            height: Math.min(160, Math.max(28, area.implicitHeight))
            TextArea {
                id: area
                objectName: "helper-box"
                Accessible.name: "Message " + view.name
                placeholderText: view.running ? "Message " + view.name + "…" : "It has finished. A message wakes it up."
                placeholderTextColor: Theme.t3
                color: Theme.t1
                selectionColor: Theme.accentFill
                selectedTextColor: "#ffffff"
                font.pixelSize: Theme.body
                leftPadding: 8
                rightPadding: 8
                topPadding: 5
                bottomPadding: 5
                wrapMode: TextEdit.Wrap
                background: null
                onTextChanged: if (text !== view.box.draft) Rows.boxes.change(view.key, { draft: text })
                Keys.onPressed: (event) => {
                    if (event.key !== Qt.Key_Return && event.key !== Qt.Key_Enter) return
                    if (event.modifiers & (Qt.ShiftModifier | Qt.AltModifier)) insert(cursorPosition, "\n")
                    else view.send()
                    event.accepted = true
                }
            }
        }
        BoxSend {
            id: go
            anchors.right: parent.right
            anchors.rightMargin: 5
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 5
            enabled: view.sends
            onClicked: view.send()
        }
    }
}
