import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/visuals.mjs" as V

// A reply's card (` ```ui `), as the web's (`apps/ui/src/visuals/UiCard.tsx`): its program runs in the session's
// sandbox (`cardStart`, `omp_core::cards`: QuickJS on a thread of its own, no network, ended when it stops answering)
// and answers with a description tree, drawn here with the window's own controls (`CardNode.qml`). A gesture goes back
// to the program (`cardCall`), which answers with the tree again. What a card may ask for beyond drawing (copy, open an
// http(s) address, put words in the message box) runs only for the reader's latest gesture on it, once, within 2 s.
ColumnLayout {
    id: view
    property string source: ""
    property var session: null
    /** Start the program (the fence is closed). */
    property bool active: false
    /** The room held while the program starts. */
    property real reserved: 200
    property string cardId: ""
    property var tree: null
    property string problem: ""
    property real lastGesture: 0
    property bool gestureUsed: true
    spacing: 6

    function start() {
        if (!active || session === null || cardId !== "" || source === "") return
        let program
        try {
            program = V.cardProgram(source)
        } catch (error) {
            problem = "This interface could not be drawn."
            return
        }
        cardId = session.cardStart(program, JSON.stringify(V.cardNames(source)))
    }
    /** The reader's gesture: the program's function `handle` called with `args`. */
    function call(handle, args) {
        if (cardId === "" || handle === null || handle === undefined || handle.$handle === undefined) return
        lastGesture = Date.now()
        gestureUsed = false
        session.cardCall(cardId, handle.$handle, JSON.stringify(args || []))
    }
    function effect(reply) {
        if (gestureUsed || Date.now() - lastGesture > 2000) return
        gestureUsed = true
        if (reply.effect === "open" && /^https?:\/\//i.test(reply.value.trim())) Qt.openUrlExternally(reply.value.trim())
        else if (reply.effect === "copy" || reply.effect === "send") clipboardHelper.copy(reply.value)
    }

    onActiveChanged: start()
    onSessionChanged: start()
    Component.onCompleted: start()
    Component.onDestruction: if (cardId !== "" && session !== null) session.cardStop(cardId)

    Connections {
        target: view.session
        function onCardReplied(id, replies) {
            if (id !== view.cardId) return
            for (const reply of JSON.parse(replies)) {
                if (reply.kind === "tree") {
                    view.tree = reply.tree
                    view.problem = ""
                } else if (reply.kind === "error") view.problem = "This interface could not be drawn."
                else if (reply.kind === "effect") view.effect(reply)
            }
        }
    }

    // Copying through a hidden field: QML has no clipboard of its own.
    TextEdit {
        id: clipboardHelper
        visible: false
        function copy(text) {
            clipboardHelper.text = text
            clipboardHelper.selectAll()
            clipboardHelper.copy()
            clipboardHelper.text = ""
        }
    }

    Rectangle {
        visible: view.tree === null && view.problem === ""
        Layout.fillWidth: true
        Layout.preferredHeight: view.reserved
        radius: Theme.boxRadius
        color: Theme.card
        border.color: Theme.l2
        Label {
            anchors.centerIn: parent
            text: "Building…"
            color: Theme.t3
            font.pixelSize: Theme.small
        }
    }

    Loader {
        active: view.tree !== null
        Layout.fillWidth: true
        source: "CardNode.qml"
        onLoaded: {
            item.tree = Qt.binding(function () { return view.tree })
            item.card = view
        }
    }

    Rectangle {
        visible: view.problem !== ""
        Layout.fillWidth: true
        implicitHeight: problemLabel.implicitHeight + 16
        radius: Theme.boxRadius
        color: "transparent"
        border.color: Theme.l2
        Label {
            id: problemLabel
            anchors.fill: parent
            anchors.margins: 8
            text: view.problem
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
    }
}
