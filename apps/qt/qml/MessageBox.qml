import QtQuick
import QtQuick.Controls
import QtQuick.Dialogs
import QtQuick.Layouts
import "attach.mjs" as Attach
import "keys.mjs" as KeyTable
import app.omp.desktop

// The message box as it is drawn everywhere, in a chat, in a Workbench thread and at the foot of a chat's Workbench (the
// web's `MessageBox.tsx`): the text with its references kept whole, the pictures and files that go with it, the `@` (and a
// chat's `/`) menu, voice input with the recording in the text's place, and secrets. Enter sends, Shift+Enter or Alt+Enter
// starts a line. What only one kind of box has comes in from its owner: a chat's settings, its Stop and queue, its keys.
ColumnLayout {
    id: shell
    required property var session
    /** Tells what this box asks omp's extensions from what another does (`BoxMenu`). */
    property string name: "chat"
    /** The session whose chat's files, extensions and commands the menu offers; null: no menu. */
    property var menuOf: session
    /** Whether the menu may open now: several boxes ask over one session. */
    property bool listens: area.activeFocus
    /** The text may be a command: `/` lists them. */
    property bool commands: false
    property string label: "Message"
    property string placeholder: ""
    /** A short word on the box's foot: what Enter does. */
    property string hint: ""
    /** Send was pressed and the message goes once this is over, said in the hint's place; "" for nothing. */
    property string waiting: ""
    /** Why something did not go or was not attached, on a line of its own over the box: one cut off beside the box's keys
     *  could not be read. */
    property string problem: ""
    /** Which box this is now: a recording's words, and a secret's placeholder, go only into the one they were for. */
    property string place: ""
    /** Its parts carry their names for a tour's steps: the chat's box alone. */
    property bool tour: false

    // —— What goes with the text: the owner's, by these ——
    /** `{name, thumb}` each: the Nth is "[Image #N]" in the text. */
    property var pictures: []
    /** `{name, size, progress}` each: `progress` is null once it is there, or `failed` says why it is not; `again`: this
     *  computer still has it. */
    property var files: []
    /** Files go along too, not pictures alone. */
    property bool takesFiles: true
    /** Files picked, dropped or copied, by their paths. */
    signal attached(var paths)
    /** A picture or a file taken out again (`×`); the picture's marker is out of the text already. */
    signal pictureOut(int index)
    signal fileOut(int index)
    /** Try again on a file that did not get up. */
    signal fileAgain(int index)
    /** Takes the picture copied to the clipboard; whether there was one. */
    property var takeCopied: () => false

    /** Enter, Send or a recording's end: with `followUp` (Ctrl+Enter) behind the reply that runs. */
    signal send(bool followUp)
    /** A recording's words, sent at once. */
    signal spoken(string text)
    /** The owner's own keys, after the menu's and before Enter: whether it took the press (`{ctrl, alt, shift, enter}`). */
    property var ownKey: (event, press) => false

    // —— The owner's parts ——
    /** On the foot, after the box's own keys: a chat's settings. */
    default property alias tools: toolsRow.data
    /** How wide those are when they have room, how much they have, and whether the foot is narrow (the web's 22rem). */
    property real toolsWanted: 0
    readonly property real toolsRoom: strip.width - strip.own
    readonly property bool narrow: foot.width < Math.round(352 * Theme.rem)
    /** Left of the mic, and at the end. */
    property alias keys: ownKeys.data
    property alias sendKey: lastKey.data

    property alias text: area.text
    readonly property alias area: area
    readonly property alias pointers: pointers
    readonly property bool menuOpen: menu.open
    /** Something is written or goes along. */
    readonly property bool filled: area.text.trim() !== "" || holding
    readonly property bool holding: pictures.length > 0 || files.length > 0
    readonly property bool uploading: files.some((file) => file.progress !== null)

    spacing: 6
    // Over what stands above it while its menu is open.
    z: menu.open ? 20 : 0

    /** Puts `words` in at the caret, over what is selected, the caret after them. */
    function insert(words) {
        const start = Math.min(area.selectionStart, area.selectionEnd)
        area.remove(start, Math.max(area.selectionStart, area.selectionEnd))
        area.insert(start, words)
        area.cursorPosition = start + words.length
        area.forceActiveFocus()
    }
    /** Names pictures just added (`{n, size}` each) in the text at the caret. */
    function nameAdded(added) {
        if (added.length > 0) {
            const at = area.cursorPosition
            const words = Attach.markersAt(area.text.slice(0, at), added.map((picture) => Attach.imageMarker(picture.n, picture.size)))
            area.insert(at, words)
            area.cursorPosition = at + words.length
        }
        area.forceActiveFocus()
    }
    /** Takes the picture at `index` out and its marker out of the text: the later ones move down by one. */
    function takeOut(index) {
        const gone = index + 1
        area.text = Attach.renumberImageMarkers(area.text, (n) => (n === gone ? null : n > gone ? n - 1 : n))
        pictureOut(index)
    }
    // A paste: the files a file manager copied, else text as text (a very long one as a file), else a copied picture (QML
    // pastes only text).
    function paste() {
        // Its first 200,000 characters tell how it goes in: the page's own language crashed on the lines of 12 MB.
        const copied = JSON.parse(session.clipboardFiles(200000))
        if (Attach.pastesCopiedFiles(copied.uriList, copied.text)) {
            attached(Attach.copiedPaths(copied.uriList, copied.text))
            return true
        }
        if (takesFiles && Attach.pastesAsFile(copied.text, pictures.length)) {
            const path = session.pastedTextFile()
            if (path === "") return false
            attached([path])
            return true
        }
        return copied.text === "" && takeCopied()
    }
    function addresses(urls) {
        const all = []
        for (const url of urls) all.push(String(url))
        return Attach.copiedPaths(all.join("\n"), "")
    }

    /** Another box from here on (the same one shows another chat): a secret being saved goes into none. */
    function moveOn() {
        if (secret.item === null) return
        secret.item.goesIn = false
        secret.item.close()
    }
    /** The form for a secret, whose placeholder goes in at the caret. */
    function addSecret() {
        secret.active = true
        secret.item.goesIn = true
        secret.item.open()
    }
    Loader {
        id: secret
        active: false
        visible: false
        sourceComponent: AddSecretDialog {
            property bool goesIn: false
            intro: "Its placeholder goes into your message where the cursor is."
            onSavingStarted: goesIn = true
            onSaved: (saved) => { if (goesIn && saved.placeholder !== null) shell.insert(saved.placeholder) }
        }
    }
    Loader {
        id: picker
        active: false
        visible: false
        sourceComponent: FileDialog {
            title: shell.takesFiles ? "Attach files" : "Add images"
            fileMode: FileDialog.OpenFiles
            currentFolder: shell.session.homeFolder()
            nameFilters: shell.takesFiles ? [] : ["Pictures (*.png *.jpg *.jpeg *.gif *.webp)"]
            onAccepted: shell.attached(shell.addresses(selectedFiles))
        }
    }
    function pick() {
        picker.active = true
        picker.item.open()
    }

    // —— Voice input ——
    readonly property var voiceSettings: session.speechSettings === "" ? null : JSON.parse(session.speechSettings).settings
    readonly property bool voiceReady: voiceSettings !== null && voiceSettings !== undefined && voiceSettings.enabled
        && voiceSettings.servers.length > 0
    /** The app's one recording is in this box, in the text's place. */
    readonly property bool recording: Recording.voice.home === shell && Recording.voice.phase !== "idle"
    readonly property alias slot: slot
    /** The microphone was pressed while another box has the recording. */
    property bool elsewhere: false
    function record() {
        elsewhere = Recording.taken && !recording
        if (!elsewhere) Recording.begin(shell)
    }
    function openRecent() {
        recent.active = true
        recent.item.open()
    }
    function stands() {
        if (visible) Recording.came(shell)
        else Recording.went(shell)
    }
    onVisibleChanged: stands()
    onPlaceChanged: Qt.callLater(Recording.look)
    Component.onCompleted: stands()
    Component.onDestruction: Recording.went(shell)
    Loader {
        id: recent
        active: false
        visible: false
        sourceComponent: RecentRecordings { session: shell.session; box: shell }
    }
    Shortcut {
        sequences: KeyTable.qtSequences(KeyTable.binding("voice").hotkey)
        enabled: shell.voiceReady && area.activeFocus && !shell.recording
        onActivated: shell.record()
    }

    // —— Keys ——
    function pressed(event) {
        pointers.key(event)
        const press = {
            ctrl: (event.modifiers & (Qt.ControlModifier | Qt.MetaModifier)) !== 0,
            alt: (event.modifiers & Qt.AltModifier) !== 0,
            shift: (event.modifiers & Qt.ShiftModifier) !== 0,
            enter: event.key === Qt.Key_Return || event.key === Qt.Key_Enter
        }
        const plain = !press.ctrl && !press.alt && !press.shift
        event.accepted = true
        // The menu's row: Up and Down move, Tab and Enter take it, Esc puts the menu away.
        if (menu.open && !(press.ctrl && !press.enter)) {
            if (event.key === Qt.Key_Up || event.key === Qt.Key_Down) return menu.move(event.key === Qt.Key_Down ? 1 : -1)
            if (event.key === Qt.Key_Escape) return menu.dismiss()
            if (!press.shift && (press.enter || event.key === Qt.Key_Tab)) {
                if (menu.reading) return menu.takeWhenRead(press.enter ? press.ctrl : null)
                if (menu.rows.length > 0) return menu.take(menu.active)
            }
        }
        if (ownKey(event, press)) return
        if (event.matches(StandardKey.Paste)) {
            event.accepted = paste()
            return
        }
        if (press.enter && press.alt) return insert("\n")
        if (press.enter && !press.shift) return send(press.ctrl)
        // Tab goes to the next control, as the web's box does; it typed a tab character, and the keyboard could not leave
        // the box (live test, round 7).
        if (event.key === Qt.Key_Tab && plain) {
            const next = area.nextItemInFocusChain(true)
            if (next) next.forceActiveFocus(Qt.TabFocusReason)
            return
        }
        event.accepted = false
    }
    BoxMenu {
        id: menu
        visible: false
        session: shell.menuOf || shell.session
        box: area
        pointers: pointers
        name: shell.name
        commands: shell.commands
        listening: shell.menuOf !== null && shell.listens
        onSends: (followUp) => shell.send(followUp)
    }

    Label {
        objectName: shell.tour ? "chat-problem" : ""
        Layout.fillWidth: true
        Layout.leftMargin: 4
        Layout.rightMargin: 4
        Layout.bottomMargin: 2
        visible: text !== ""
        text: shell.problem
        textFormat: Text.PlainText
        color: Theme.bad
        font.pixelSize: Theme.px(12)
        wrapMode: Text.Wrap
    }

    RecordingElsewhere {
        visible: shell.elsewhere && Recording.taken && !shell.recording
        Layout.fillWidth: true
        onClosed: shell.elsewhere = false
    }

    Rectangle {
        // The tours' "message-box": the whole box, as the web's form carries `data-tour="message-box"`.
        objectName: shell.tour ? "message-box" : ""
        Layout.fillWidth: true
        implicitHeight: column.implicitHeight + 2
        radius: Theme.boxRadius
        color: Theme.boxFill
        // The border's line, brighter while the text has focus (`composer-box`: border-l2, focus-within:border-l4).
        border.color: drop.containsDrag ? Theme.accent : area.activeFocus ? Theme.l4 : Theme.l2

        ComposerMenu {
            visible: !shell.recording && menu.open
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.top
            anchors.bottomMargin: 6
            z: 20
            rows: menu.rows
            active: menu.active
            label: menu.words.label
            empty: menu.words.empty
            onPicked: (index) => menu.take(index)
        }
        // Files dropped on the box are attached, as the web's box takes them.
        DropArea {
            id: drop
            enabled: !shell.recording
            anchors.fill: parent
            onEntered: (drag) => { drag.accepted = drag.hasUrls }
            onDropped: (event) => {
                if (!event.hasUrls) return
                shell.attached(shell.addresses(event.urls))
                event.accept(Qt.CopyAction)
            }
        }

        ColumnLayout {
            id: column
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: 1
            spacing: 0

            // What goes with the message: each picture as "Image N" (its marker's number), each file with its size, or how
            // much of it is up; × takes one out. A chip stays while others come and a file goes up (`SteadyRepeater`).
            Flow {
                Layout.fillWidth: true
                Layout.leftMargin: 6
                Layout.rightMargin: 6
                Layout.topMargin: 4
                Layout.bottomMargin: 2
                visible: shell.holding && !shell.recording
                spacing: 8
                Accessible.name: "Attachments"
                SteadyRepeater {
                    places: shell.pictures.length
                    delegate: Chip {
                        required property int index
                        readonly property var picture: shell.pictures[index] ?? null
                        tip: picture === null ? "" : picture.name
                        thumb: picture === null ? "" : picture.thumb
                        words: "Image " + (index + 1)
                        onTakenOut: shell.takeOut(index)
                    }
                }
                SteadyRepeater {
                    places: shell.files.length
                    delegate: Chip {
                        required property int index
                        readonly property var file: shell.files[index] ?? null
                        words: file === null ? "" : file.name
                        failed: file?.failed ?? ""
                        again: failed !== "" && file.again === true
                        detail: file === null ? "" : file.progress === null ? file.size : Math.floor(file.progress * 100) + "%"
                        onAgainAsked: shell.fileAgain(index)
                        onTakenOut: shell.fileOut(index)
                    }
                }
            }

            Item {
                id: slot
                Layout.fillWidth: true
                visible: shell.recording
                implicitHeight: shell.recording ? Recording.voice.implicitHeight : 0
            }
            ScrollView {
                visible: !shell.recording
                Layout.fillWidth: true
                // The web's textarea: two lines' room at least (42 px), 12 14 4 around the text.
                Layout.preferredHeight: Math.min(200, Math.max(42, area.implicitHeight))
                TextArea {
                    id: area
                    placeholderText: shell.placeholder
                    persistentSelection: secret.item !== null && secret.item.visible
                    Accessible.name: shell.label
                    wrapMode: TextEdit.Wrap
                    color: Theme.t1
                    placeholderTextColor: Theme.t3
                    selectionColor: Theme.accentFill
                    selectedTextColor: "#ffffff"
                    font.pixelSize: Theme.px(14)
                    font.family: Theme.boxFont
                    background: null
                    topPadding: 12
                    leftPadding: 14
                    rightPadding: 14
                    bottomPadding: 4
                    // A picture's marker, a secret's placeholder and a file from the `@` menu are one block each.
                    WholePointers {
                        id: pointers
                        box: area
                    }
                    Keys.onPressed: (event) => shell.pressed(event)
                }
            }

            // One row at any width, Send at its end, as the web's (#2845's narrow panels): short of room, the owner's
            // settings shorten (`toolsRoom`, `narrow`); narrower still (three windows side by side) they scroll sideways and
            // Send keeps its place. It was cut off at the window's edge (live test, round 7).
            RowLayout {
                id: foot
                visible: !shell.recording
                Layout.fillWidth: true
                Layout.leftMargin: 8
                Layout.rightMargin: 8
                Layout.bottomMargin: 8
                spacing: 4
                Flickable {
                    id: strip
                    // Counted from the keys, not the row, so the sizes make no loop.
                    readonly property real own: attachKey.width + secretKey.width + 2 * toolsRow.spacing
                    Layout.fillWidth: true
                    Layout.minimumWidth: 0
                    Layout.preferredWidth: own + shell.toolsWanted
                    Layout.maximumWidth: own + shell.toolsWanted
                    implicitHeight: toolsRow.implicitHeight
                    contentWidth: toolsRow.implicitWidth
                    contentHeight: height
                    clip: contentWidth > width
                    flickableDirection: Flickable.HorizontalFlick
                    boundsBehavior: Flickable.StopAtBounds
                    Row {
                        id: toolsRow
                        height: strip.height
                        spacing: 4
                        FootKey {
                            id: attachKey
                            anchors.verticalCenter: parent.verticalCenter
                            objectName: shell.tour ? "attach-files" : ""
                            shape: "paperclip"
                            label: shell.takesFiles ? "Attach files" : "Add images"
                            tip: label + ", or drop them on the box"
                            onClicked: shell.pick()
                        }
                        FootKey {
                            id: secretKey
                            anchors.verticalCenter: parent.verticalCenter
                            objectName: shell.tour ? "add-secret" : ""
                            shape: "key-round"
                            label: "Add a secret"
                            tip: "Add a secret: the AI sees only its placeholder"
                            focusPolicy: Qt.TabFocus
                            onClicked: shell.addSecret()
                        }
                    }
                }
                Label {
                    Layout.fillWidth: true
                    Layout.rightMargin: 4
                    horizontalAlignment: Text.AlignRight
                    text: shell.waiting !== "" ? shell.waiting : shell.hint
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    elide: Text.ElideRight
                }
                RowLayout {
                    id: ownKeys
                    visible: children.length > 0
                    spacing: 4
                }
                // Voice input sits just left of Send, while it is on and a server is named (followed live): the two ways to
                // say something, side by side.
                FootKey {
                    objectName: shell.tour ? "voice-input" : ""
                    visible: shell.voiceReady
                    shape: "mic"
                    label: "Voice input"
                    tip: "Voice input (Alt+V) · right-click: recent recordings"
                    onClicked: shell.record()
                    TapHandler {
                        acceptedDevices: Theme.pointers
                        acceptedButtons: Qt.RightButton
                        onTapped: shell.openRecent()
                    }
                }
                RowLayout {
                    id: lastKey
                    spacing: 0
                }
            }
        }
    }

    component FootKey: ToolButton {
        id: button
        required property string shape
        required property string label
        required property string tip
        implicitWidth: 28
        implicitHeight: 28
        Accessible.name: label
        ToolTip.visible: hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
        contentItem: Item {
            Icon { anchors.centerIn: parent; shape: button.shape; color: button.hovered ? Theme.t1 : Theme.t3 }
        }
        background: Rectangle { radius: Theme.radius(6); color: button.hovered ? Theme.l1 : "transparent" }
    }
    /** One picture or file that goes with the text. */
    component Chip: Rectangle {
        id: chip
        property string words: ""
        property string detail: ""
        property string tip: ""
        /** The picture's own, small; a file has its icon. */
        property string thumb: ""
        /** Why it is not there, and whether it can go again. */
        property string failed: ""
        property bool again: false
        signal takenOut()
        signal againAsked()
        width: chipRow.implicitWidth + 10
        height: 36
        radius: Theme.radius(6)
        color: Theme.raise
        border.color: Theme.l2
        ToolTip.visible: tip !== "" && over.hovered
        ToolTip.delay: Theme.tipDelay
        ToolTip.text: tip
        HoverHandler { id: over }
        RowLayout {
            id: chipRow
            x: 4
            anchors.verticalCenter: parent.verticalCenter
            spacing: 6
            Rectangle {
                Layout.preferredWidth: 28
                Layout.preferredHeight: 28
                radius: Theme.radius(4)
                color: chip.thumb === "" ? Theme.l2 : "transparent"
                Icon { anchors.centerIn: parent; visible: chip.thumb === ""; shape: "file-text"; size: 16; color: Theme.t2 }
                Image {
                    anchors.fill: parent
                    visible: chip.thumb !== ""
                    source: chip.thumb
                    sourceSize: Qt.size(56, 56)
                    fillMode: Image.PreserveAspectCrop
                    asynchronous: true
                }
            }
            Label {
                Layout.maximumWidth: 160
                text: chip.words
                elide: Text.ElideRight
                color: Theme.t2
                font.pixelSize: Theme.px(12)
            }
            Label {
                id: notUp
                visible: chip.failed !== ""
                text: "Not uploaded"
                color: Theme.bad
                font.pixelSize: Theme.px(12)
                Accessible.description: chip.failed
                HoverHandler { id: overNotUp }
                ToolTip.visible: overNotUp.hovered
                ToolTip.delay: Theme.tipDelay
                ToolTip.text: chip.failed
            }
            AppButton {
                visible: chip.again
                size: "xs"
                variant: "ghost"
                text: "Try again"
                Accessible.name: "Try again: " + chip.words
                onClicked: chip.againAsked()
            }
            Label {
                visible: chip.detail !== "" && chip.failed === ""
                text: chip.detail
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                font.features: ({ "tnum": 1 })
            }
            RemoveButton {
                label: "Remove " + chip.words
                onClicked: chip.takenOut()
            }
        }
    }
}
