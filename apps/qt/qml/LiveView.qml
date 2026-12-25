import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "browser.mjs" as Browser

// A page of the app's own browser, live (the web's `LiveView`): its frames drawn, and the pointer, the keys and pasted
// text sent back in the page's own pixels; the field under it types into the page. Whoever shows it says which page's
// frames the session watches (`watchBrowserTab`).
ColumnLayout {
    id: live
    required property var session
    /** The page's id; "" for none. */
    property string page: ""
    property string title: ""
    signal failed(string words)
    spacing: 0

    PortCalls { id: calls }
    readonly property var inputs: Browser.inputLine((input, done) => calls.call("A0.browser", "input", { id: live.page, input: input }, done, (words) => {
        done()
        live.failed(words)
    }))
    function send(input) { if (page !== "") inputs.add(input) }
    // The page is drawn at the size it is shown at.
    function tell() {
        if (!visible || page === "") return
        calls.call("A0.browser", "view", {
            id: page, width: Math.max(200, Math.round(view.width)), height: Math.max(200, Math.round(view.height))
        }, () => {}, () => {})
    }
    onPageChanged: tellSoon.restart()
    onVisibleChanged: tellSoon.restart()
    Timer { id: tellSoon; interval: 150; onTriggered: live.tell() }

    function modifiersOf(event) {
        return {
            altKey: (event.modifiers & Qt.AltModifier) !== 0, ctrlKey: (event.modifiers & Qt.ControlModifier) !== 0,
            metaKey: (event.modifiers & Qt.MetaModifier) !== 0, shiftKey: (event.modifiers & Qt.ShiftModifier) !== 0
        }
    }
    readonly property var named: {
        const keys = {}
        keys[Qt.Key_Shift] = ["Shift", "ShiftLeft", 16]
        keys[Qt.Key_Control] = ["Control", "ControlLeft", 17]
        keys[Qt.Key_Alt] = ["Alt", "AltLeft", 18]
        keys[Qt.Key_Meta] = ["Meta", "MetaLeft", 91]
        keys[Qt.Key_Return] = keys[Qt.Key_Enter] = ["Enter", "Enter", 13]
        keys[Qt.Key_Backspace] = ["Backspace", "Backspace", 8]
        keys[Qt.Key_Tab] = keys[Qt.Key_Backtab] = ["Tab", "Tab", 9]
        keys[Qt.Key_Escape] = ["Escape", "Escape", 27]
        keys[Qt.Key_Delete] = ["Delete", "Delete", 46]
        keys[Qt.Key_Left] = ["ArrowLeft", "ArrowLeft", 37]
        keys[Qt.Key_Up] = ["ArrowUp", "ArrowUp", 38]
        keys[Qt.Key_Right] = ["ArrowRight", "ArrowRight", 39]
        keys[Qt.Key_Down] = ["ArrowDown", "ArrowDown", 40]
        keys[Qt.Key_Home] = ["Home", "Home", 36]
        keys[Qt.Key_End] = ["End", "End", 35]
        keys[Qt.Key_PageUp] = ["PageUp", "PageUp", 33]
        keys[Qt.Key_PageDown] = ["PageDown", "PageDown", 34]
        keys[Qt.Key_Insert] = ["Insert", "Insert", 45]
        keys[Qt.Key_Space] = [" ", "Space", 32]
        return keys
    }
    /** A key as the browser names it (`KeyboardEvent`). */
    function pageKey(event) {
        let [key, code, keyCode] = named[event.key] || [event.text, "Unidentified", 0]
        if (named[event.key] === undefined) {
            // With Ctrl the text is a control character; the key itself is named by its letter.
            if (event.key >= Qt.Key_A && event.key <= Qt.Key_Z && (key.length !== 1 || key < " "))
                key = String.fromCharCode(event.key + (event.modifiers & Qt.ShiftModifier ? 0 : 32))
            if (key.length === 1) keyCode = key.toUpperCase().charCodeAt(0)
            if (/^[a-z]$/i.test(key)) code = "Key" + key.toUpperCase()
            else if (/^\d$/.test(key)) code = "Digit" + key
        }
        return Object.assign({ key: key || "Unidentified", code: code, keyCode: keyCode, isComposing: false }, modifiersOf(event))
    }
    function pasteText() {
        const pasted = JSON.parse(session.clipboardFiles(10000))
        if (pasted.text !== "") send({ kind: "text", text: pasted.text })
    }
    function typed() {
        if (field.text !== "") send({ kind: "text", text: field.text.slice(0, 10000) })
        field.clear()
    }
    function enter() {
        typed()
        send({ kind: "key", type: "keyDown", key: "Enter", code: "Enter", keyCode: 13, text: "\r", modifiers: 0 })
        send({ kind: "key", type: "keyUp", key: "Enter", code: "Enter", keyCode: 13, modifiers: 0 })
    }

    Item {
        id: view
        Layout.fillWidth: true
        Layout.fillHeight: true
        Layout.minimumHeight: 200
        clip: true
        activeFocusOnTab: true
        Accessible.role: Accessible.Client
        Accessible.name: "Page: " + (live.title || "new page")
        onWidthChanged: tellSoon.restart()
        onHeightChanged: tellSoon.restart()
        Rectangle { anchors.fill: parent; color: "#ffffff" }
        Image {
            id: frame
            anchors.fill: parent
            source: live.session.browserFrame
            fillMode: Image.Stretch
            cache: false
            asynchronous: true
            retainWhileLoading: true
        }
        Label {
            x: 16
            y: 16
            visible: live.session.browserFrame === ""
            text: "Drawing the page…"
            color: Theme.t3
            font.pixelSize: Theme.small
        }
        MouseArea {
            id: pointer
            anchors.fill: parent
            acceptedButtons: Qt.LeftButton | Qt.MiddleButton | Qt.RightButton
            hoverEnabled: true
            function tell(type, mouse, button, clicks) {
                const at = Browser.coordinatesOf(mouse.x, mouse.y, { x: 0, y: 0, width: width, height: height },
                                                 { width: frame.implicitWidth, height: frame.implicitHeight })
                live.send({
                    kind: "mouse", type: type, x: at.x, y: at.y, button: button, clickCount: clicks,
                    modifiers: Browser.modifiersOf(live.modifiersOf(mouse))
                })
            }
            function buttonOf(mouse) {
                return mouse.button === Qt.RightButton ? "right" : mouse.button === Qt.MiddleButton ? "middle" : "left"
            }
            onPressed: (mouse) => {
                view.forceActiveFocus(Qt.MouseFocusReason)
                tell("mousePressed", mouse, buttonOf(mouse), 1)
            }
            onReleased: (mouse) => tell("mouseReleased", mouse, buttonOf(mouse), 1)
            onPositionChanged: (mouse) => tell("mouseMoved", mouse, mouse.buttons & Qt.LeftButton ? "left" : "none", 0)
            onWheel: (wheel) => {
                const at = Browser.coordinatesOf(wheel.x, wheel.y, { x: 0, y: 0, width: width, height: height },
                                                 { width: frame.implicitWidth, height: frame.implicitHeight })
                live.send({
                    kind: "wheel", x: at.x, y: at.y, deltaX: -wheel.angleDelta.x / 120 * 100, deltaY: -wheel.angleDelta.y / 120 * 100,
                    modifiers: Browser.modifiersOf(live.modifiersOf(wheel))
                })
            }
        }
        // Esc is the page's while it has the keys: it does not close the dialog the page is in.
        Keys.onShortcutOverride: (event) => { if (event.key === Qt.Key_Escape) event.accepted = true }
        Keys.onPressed: (event) => {
            const held = live.modifiersOf(event)
            const pastes = ((held.ctrlKey || held.metaKey) && !held.altKey && event.key === Qt.Key_V)
                           || (held.shiftKey && event.key === Qt.Key_Insert)
            const input = pastes ? null : Browser.keyInput(live.pageKey(event), "keyDown")
            if (pastes) live.pasteText()
            else if (input !== null) live.send(input)
            event.accepted = pastes || input !== null
        }
        Keys.onReleased: (event) => {
            const input = Browser.keyInput(live.pageKey(event), "keyUp")
            if (input !== null) { event.accepted = true; live.send(input) }
        }
    }
    Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
    RowLayout {
        Layout.fillWidth: true
        Layout.margins: 4
        Layout.leftMargin: 8
        Layout.rightMargin: 8
        spacing: 4
        AppField {
            id: field
            Layout.fillWidth: true
            implicitHeight: 26
            leftPadding: 9
            rightPadding: 9
            line: Theme.l2
            placeholderText: "Type into the page, then Enter"
            Accessible.name: "Type into the page"
            font.pixelSize: Theme.small
            onAccepted: live.enter()
        }
        // Into the page without Enter: a name and a password on one page, each in its field.
        AppButton {
            visible: field.text !== ""
            variant: "secondary"
            size: "xs"
            text: "Type"
            onClicked: live.typed()
        }
    }
}
