import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "attach.mjs" as Attach
import "keys.mjs" as KeyTable
import "threads.mjs" as T

// A Workbench text box, the list's and a thread's alike, as the web's (`WorkbenchBox.tsx`): Enter sends, Shift+Enter
// starts a line, and it grows with its text. Pictures come in too (pasted, dropped, or Add images), each named in the text
// at the caret and shown under it; `@` opens the folder's files and what omp's extensions offer (a note app's pages);
// what the text points to is one block each
// (`WholePointers.qml`); and the microphone writes into it. The text, the pictures and the foot's hint start at one left
// edge. One that does not go comes back whole (`takeBack`).
ColumnLayout {
    id: threadBox
    required property var session
    /** What the box is for: its pictures are kept under it (`Boxes`). */
    property string keptKey: ""
    /** The session of the chat it writes to, whose folder's files `@` offers; null where there is no such chat. */
    property var mentions: session
    property alias text: area.text
    /** The text with each mention as its link: what is kept of it until it goes (`Workbench.qml`). */
    readonly property string whole: pointers.expanded(area.text)
    readonly property bool active: area.activeFocus
    property string placeholder: ""
    property string label: ""
    /** A short word on the foot, left of the buttons. */
    property string hint: ""
    property string sendLabel: "Send"
    /** Why the last one did not go, until the next. */
    property string problem: ""
    /** The text to send with its pictures' markers numbered as `images`, and the text as it was typed. */
    signal going(string text, var images, string typed)

    spacing: 4

    function focusText() { area.forceActiveFocus() }
    /** Shows a kept text, a mention's link as its label. */
    function show(text) { area.text = pointers.learn({ text: text, caret: 0 }).text }
    /** What was typed at `typed` went: the box keeps what came after it, and starts afresh. */
    function clearSent(typed) {
        area.text = T.afterSend(area.text, typed)
        pictures.clear()
        pointers.forget()
    }
    function send() {
        const typed = area.text
        if (typed.trim() === "" && pictures.pictures.length === 0) return
        const sent = pictures.payload(typed)
        going(pointers.expanded(sent.text), sent.images, typed)
    }
    /** For the recorder: what is dropped on it, and its words sent at once. */
    function attachPaths(paths) { pictures.addPaths(paths) }

    // The `@` menu: the folder's files and omp's extensions' rows.
    BoxMenu {
        id: menu
        session: threadBox.mentions || threadBox.session
        box: area
        pointers: pointers
        name: "thread"
        listening: area.activeFocus && threadBox.mentions !== null
    }

    readonly property var voiceSettings: session.speechSettings === "" ? null : JSON.parse(session.speechSettings).settings
    readonly property bool voiceReady: voiceSettings !== null && voiceSettings !== undefined && voiceSettings.enabled
        && voiceSettings.servers.length > 0
    readonly property bool recording: recorder.item !== null && recorder.item.phase !== "idle"
    // Made at the first use: a recorder reads its recordings as it is made, and every pane has two of these boxes.
    function record() {
        recorder.active = true
        recorder.item.start()
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("voice").hotkey)
        // The recorder has the same keys once it is there.
        enabled: threadBox.voiceReady && area.activeFocus && !recorder.active
        onActivated: threadBox.record()
    }

    Rectangle {
        id: frame
        Layout.fillWidth: true
        implicitHeight: column.implicitHeight + 12
        radius: Theme.radius(10)
        color: Theme.card
        border.color: area.activeFocus || drop.containsDrag ? Theme.l4 : Theme.l3
        // Over the list above it while its menu is open.
        z: menu.open ? 20 : 0

        ComposerMenu {
            visible: menu.open
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.top
            anchors.bottomMargin: 6
            rows: menu.rows
            active: menu.active
            label: menu.words.label
            empty: menu.words.empty
            onPicked: (index) => menu.take(index)
        }
        // Pictures dropped on the box go in at the caret.
        DropArea {
            id: drop
            anchors.fill: parent
            onEntered: (drag) => { drag.accepted = drag.hasUrls }
            onDropped: (event) => {
                if (!event.hasUrls) return
                const addresses = []
                for (const address of event.urls) addresses.push(String(address))
                pictures.addPaths(Attach.copiedPaths(addresses.join("\n"), ""))
                event.accept(Qt.CopyAction)
            }
        }
        ColumnLayout {
            id: column
            x: 8
            y: 6
            width: parent.width - 16
            spacing: 4
            Loader {
                id: recorder
                Layout.fillWidth: true
                active: false
                visible: threadBox.recording
                sourceComponent: VoiceRecorder {
                    session: threadBox.session
                    chatView: threadBox
                    box: area
                    place: threadBox.keptKey
                    sendText: (text) => threadBox.going(text, [], "")
                }
            }
            ScrollView {
                Layout.fillWidth: true
                Layout.preferredHeight: Math.min(200, area.implicitHeight)
                visible: !threadBox.recording
                TextArea {
                    id: area
                    placeholderText: threadBox.placeholder
                    Accessible.name: threadBox.label
                    wrapMode: TextEdit.Wrap
                    color: Theme.t1
                    placeholderTextColor: Theme.t3
                    selectionColor: Theme.accentFill
                    font.pixelSize: Theme.px(14)
                    background: null
                    topPadding: 4
                    bottomPadding: 4
                    leftPadding: 4
                    rightPadding: 4
                    WholePointers {
                        id: pointers
                        box: area
                    }
                    Keys.onPressed: (event) => {
                        pointers.key(event)
                        const plain = !(event.modifiers & (Qt.ShiftModifier | Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))
                        const enter = event.key === Qt.Key_Return || event.key === Qt.Key_Enter
                        const some = menu.open && menu.rows.length > 0
                        if (some && plain && (event.key === Qt.Key_Up || event.key === Qt.Key_Down)) {
                            menu.move(event.key === Qt.Key_Up ? -1 : 1)
                            event.accepted = true
                        } else if (some && plain && (event.key === Qt.Key_Tab || enter)) {
                            menu.take(menu.active)
                            event.accepted = true
                        } else if (menu.open && event.key === Qt.Key_Escape) {
                            menu.dismiss()
                            event.accepted = true
                        } else if (enter && !(event.modifiers & Qt.ShiftModifier)) {
                            threadBox.send()
                            event.accepted = true
                        } else if (event.matches(StandardKey.Paste)) {
                            event.accepted = pictures.paste()
                        }
                    }
                }
            }
            BoxPictures {
                id: pictures
                Layout.fillWidth: true
                Layout.leftMargin: 4
                session: threadBox.session
                box: area
                keptKey: threadBox.keptKey
            }
            RowLayout {
                Layout.fillWidth: true
                visible: !threadBox.recording
                spacing: 4
                Label {
                    Layout.fillWidth: true
                    Layout.leftMargin: 4
                    text: threadBox.hint
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    elide: Text.ElideRight
                }
                FootButton {
                    shape: "image-plus"
                    tip: "Add images (or paste or drop them)"
                    onClicked: pictures.pick()
                }
                FootButton {
                    visible: threadBox.voiceReady
                    shape: "mic"
                    tip: "Voice input (Alt+V) · right-click: recent recordings"
                    Accessible.name: "Voice input"
                    onClicked: threadBox.record()
                    TapHandler {
                        acceptedDevices: Theme.pointers
                        acceptedButtons: Qt.RightButton
                        onTapped: {
                            recorder.active = true
                            recorder.item.openRecent()
                        }
                    }
                }
                BoxSend {
                    enabled: area.text.trim() !== "" || pictures.pictures.length > 0
                    tip: threadBox.sendLabel + " (Enter)"
                    onClicked: threadBox.send()
                }
            }
        }
    }
    Label {
        Layout.fillWidth: true
        Layout.leftMargin: 12
        visible: text !== ""
        text: threadBox.problem !== "" ? threadBox.problem : pictures.problem
        color: Theme.bad
        font.pixelSize: Theme.px(12)
        wrapMode: Text.Wrap
    }

    component FootButton: ToolButton {
        id: foot
        property string shape: ""
        property string tip: ""
        implicitWidth: 28
        implicitHeight: 28
        Accessible.name: tip
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
        contentItem: Item {
            Icon { anchors.centerIn: parent; shape: foot.shape; size: 16; color: foot.hovered ? Theme.t1 : Theme.t3 }
        }
        background: Rectangle { radius: Theme.radius(4); color: foot.hovered ? Theme.l1 : "transparent" }
    }
}
