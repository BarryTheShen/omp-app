import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "pairing.mjs" as P
import "pressed.mjs" as Pressed

// The devices asking to pair, as the web app's prompt asks (`pairing/RequestPrompt.tsx`): each with its name and kind, where
// it asks from, the 6 digits it shows, what a panel's request means, Allow and Deny. All that wait stand in it side by side:
// with one at a time, a stranger who asked first was taken for the person's own. While the window is in the background a
// desktop notification says so too. Esc puts the prompt away (the requests wait in the server's list of devices); it closes
// by itself when they are answered elsewhere or end.
Popup {
    id: prompt
    required property var session

    readonly property var requests: {
        try {
            return JSON.parse(session.pairingRequests || "[]")
        } catch (error) {
            return []
        }
    }
    /** The requests put away with Esc (by id). */
    property var putAway: ({})
    property string problem: ""
    readonly property PortCalls calls: PortCalls {}
    readonly property AskedFrom from: AskedFrom { calls: prompt.calls; requests: prompt.requests }
    /**
     * Answered, one goes at the press; refused, it is back with why. The others take no press until its answer is in: a
     * double click never answers one that moved under it.
     */
    readonly property var answered: Pressed.pressesOf(session.presses, "requests")
    readonly property var waiting: requests.filter((each) => putAway[each.id] !== true && !answered.some((press) => press.on === each.id))
    /** The only one waiting, which has the whole prompt. */
    readonly property var alone: waiting.length === 1 ? waiting[0] : null

    onRequestsChanged: {
        const active = prompt.parent && prompt.parent.Window.window ? prompt.parent.Window.window.active : true
        // Each request is told once in the app, whichever window hears it first.
        for (const each of requests) {
            if (P.firstTell(each.id) && !active) session.notify("A device wants to pair", P.notifyBody(each))
        }
    }
    /** Those that stood there last. Another came or one ended: what is pressed right after was meant for what stood there. */
    property string stood: ""
    readonly property Timer moved: Timer { interval: Pressed.DOUBLE_MS }
    onWaitingChanged: {
        const stand = waiting.map((each) => each.id).join(" ")
        if (opened && stand !== stood) moved.restart()
        stood = stand
        if (waiting.length > 0 && !opened) open()
        else if (waiting.length === 0 && opened) close()
    }
    function answer(request, allow) {
        if (moved.running) return
        problem = ""
        const step = ["A0.devices", allow ? "allow" : "deny", { requestId: request.id }]
        calls.press({ kind: "requests", on: request.id, makes: { gone: true }, steps: [step] },
                    (overview) => { session.pairingRequests = JSON.stringify(overview.requests) }, (words) => { prompt.problem = words })
    }

    parent: Overlay.overlay
    anchors.centerIn: parent
    width: Math.min(440, (parent ? parent.width : 440) - 48)
    height: Math.min(implicitHeight, (parent ? parent.height : 600) - 32)
    modal: true
    padding: 24
    // The prompt takes the keys while it shows: Esc puts it away instead of reaching the chat beneath (where it stops
    // the turn).
    focus: true
    closePolicy: Popup.CloseOnEscape
    onClosed: {
        problem = ""
        if (waiting.length === 0) return
        // Esc: they wait in the list.
        const next = Object.assign({}, putAway)
        for (const each of waiting) next[each.id] = true
        putAway = next
    }
    Overlay.modal: Scrim {}
    background: PopSurface {}

    contentItem: ColumnLayout {
        Accessible.role: Accessible.Dialog
        Accessible.name: P.askTitle(prompt.waiting.length)
        spacing: 12
        DialogTitle { Layout.fillWidth: true; text: P.askTitle(prompt.waiting.length) }
        Words {
            styled: true
            text: prompt.alone === null
                  ? "<b>" + P.SEVERAL_ASK + "</b> Once paired, a device can use the app as you: your chats, files and settings."
                  : P.whoAsks(prompt.alone) + " asks to pair with this app. Once paired, it can use the app as you: your chats, files and settings."
        }
        Words {
            readonly property var from: prompt.alone === null ? null : prompt.from.words(prompt.alone.id)
            visible: from !== null
            text: from ?? ""
        }
        PairDigits {
            visible: prompt.alone !== null
            Layout.fillWidth: true
            code: prompt.alone === null ? "" : prompt.alone.code
        }
        Warning { request: prompt.alone }
        Flickable {
            id: list
            visible: prompt.alone === null
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.minimumHeight: 80
            implicitHeight: rows.implicitHeight
            contentHeight: rows.implicitHeight
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            SmoothScroll {}
            ScrollBar.vertical: AppScrollBar {}
            /** The keys came to a row that is not all in sight. */
            function show(row) {
                contentY = Math.max(Math.min(contentY, row.y), row.y + row.height - height)
            }
            ColumnLayout {
                id: rows
                width: list.width
                spacing: 16
                Accessible.role: Accessible.List
                Accessible.name: "Asking to pair"
                KeyedRepeater {
                    items: prompt.alone === null ? prompt.waiting : []
                    delegate: ColumnLayout {
                        id: row
                        required property string json
                        readonly property var request: JSON.parse(json)
                        readonly property var from: prompt.from.words(request.id)
                        Layout.fillWidth: true
                        spacing: 8
                        Accessible.role: Accessible.ListItem
                        Accessible.name: request.name
                        Words {
                            styled: true
                            text: P.whoAsks(row.request) + " asks to pair." + (row.from ? " " + P.plain(row.from) : "")
                        }
                        Warning { request: row.request }
                        PairDigits {
                            Layout.fillWidth: true
                            code: row.request.code
                            AnswerButton { allows: false; request: row.request; onActiveFocusChanged: if (activeFocus) list.show(row) }
                            AnswerButton { allows: true; request: row.request; onActiveFocusChanged: if (activeFocus) list.show(row) }
                        }
                    }
                }
            }
        }
        Words {
            styled: true
            text: "<b>Allow</b> only if the digits match and you just asked on that device. <b>Deny</b> turns it down; it "
                  + "can ask again. Esc puts this away: the request waits in Settings → App → Devices."
            color: Theme.t3
            font.pixelSize: Theme.px(12)
        }
        Words {
            visible: text !== ""
            text: prompt.problem
            color: Theme.bad
            Accessible.role: Accessible.AlertMessage
        }
        RowLayout {
            visible: prompt.alone !== null
            Layout.alignment: Qt.AlignRight
            spacing: 8
            AnswerButton { allows: false; request: prompt.alone }
            AnswerButton { allows: true; request: prompt.alone }
        }
    }

    component Words: Label {
        property bool styled: false
        Layout.fillWidth: true
        textFormat: styled ? Text.StyledText : Text.PlainText
        color: Theme.t2
        font.pixelSize: Theme.body
        wrapMode: Text.WordWrap
    }
    /** What a panel's request means. */
    component Warning: Words {
        property var request: null
        visible: text !== ""
        text: request === null ? "" : P.panelWarning(request) ?? ""
        color: Theme.t1
        font.weight: Font.Medium
    }
    component AnswerButton: Button {
        id: button
        required property bool allows
        required property var request
        text: allows ? "Allow" : "Deny"
        enabled: prompt.answered.length === 0
        onClicked: prompt.answer(request, allows)
        // Which of them, for who hears the names alone.
        Accessible.description: request === null ? "" : request.name + ", " + P.digits(request.code)
        contentItem: Label {
            text: button.text
            color: !button.enabled ? Theme.t3 : button.allows ? "#ffffff" : Theme.t1
            font.pixelSize: Theme.body
            font.weight: button.allows ? Font.Medium : Font.Normal
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        background: Rectangle {
            implicitWidth: 84
            implicitHeight: 34
            radius: Theme.radius(8)
            color: !button.allows ? (button.hovered ? Theme.l1 : "transparent")
                 : !button.enabled ? Theme.chip : button.down ? Qt.darker(Theme.accentFill, 1.15) : Theme.accentFill
            border.width: button.visualFocus ? 2 : button.allows ? 0 : 1
            border.color: button.visualFocus ? Theme.t1 : Theme.l3
        }
    }
}
