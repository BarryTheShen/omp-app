import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "pairing.mjs" as P
import "pressed.mjs" as Pressed

// A device asking to pair, as the web app's prompt asks (`pairing/RequestPrompt.tsx`): its name and kind, the 6 digits
// it shows, what a panel's request means, Allow and Deny. While the window is in the background a desktop notification
// says so too. Esc puts the prompt away (the request waits in the server's list of devices); it closes by itself when
// the request is answered elsewhere or ends.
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
    /**
     * Answered, it closes at the press; refused, it is back with why. The next request asks once this one's answer is in: a
     * double click never answers that one too.
     */
    readonly property bool answering: {
        const answered = Pressed.pressesOf(session.presses, "requests")
        return requests.some((each) => answered.some((press) => press.on === each.id))
    }
    readonly property var request: {
        if (answering) return null
        for (const each of requests) {
            if (putAway[each.id] !== true) return each
        }
        return null
    }
    readonly property string warning: request === null ? "" : (P.panelWarning(request) || "")

    onRequestsChanged: {
        const active = prompt.parent && prompt.parent.Window.window ? prompt.parent.Window.window.active : true
        // Each request is told once in the app, whichever window hears it first.
        for (const each of requests) {
            if (P.firstTell(each.id) && !active) session.notify("A device wants to pair", P.notifyBody(each))
        }
    }
    onRequestChanged: {
        if (request !== null && !opened) open()
        else if (request === null && opened) close()
    }
    function answer(allow) {
        if (request === null) return
        problem = ""
        const step = ["A0.devices", allow ? "allow" : "deny", { requestId: request.id }]
        calls.press({ kind: "requests", on: request.id, makes: { gone: true }, steps: [step] },
                    (overview) => { session.pairingRequests = JSON.stringify(overview.requests) }, (words) => { prompt.problem = words })
    }

    parent: Overlay.overlay
    anchors.centerIn: parent
    width: Math.min(440, (parent ? parent.width : 440) - 48)
    modal: true
    padding: 24
    // The prompt takes the keys while it shows: Esc puts it away instead of reaching the chat beneath (where it stops
    // the turn).
    focus: true
    closePolicy: Popup.CloseOnEscape
    onClosed: {
        // Esc: the request waits in the list; the next one, if any, shows.
        if (request !== null) {
            const next = Object.assign({}, putAway)
            next[request.id] = true
            putAway = next
        }
    }
    Overlay.modal: Scrim {}
    background: PopSurface {}

    contentItem: ColumnLayout {
        Accessible.role: Accessible.Dialog
        Accessible.name: "A device wants to pair"
        spacing: 12
        DialogTitle { Layout.fillWidth: true; text: "A device wants to pair" }
        Label {
            Layout.fillWidth: true
            textFormat: Text.StyledText
            text: prompt.request === null ? ""
                  : "<b>" + prompt.request.name.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</b> ("
                    + (P.KIND_WORDS[prompt.request.kind] || prompt.request.kind)
                    + ") asks to pair with this app. Once paired, it can use the app as you: your chats, files and settings."
            color: Theme.t2
            font.pixelSize: Theme.body
            wrapMode: Text.WordWrap
        }
        Rectangle {
            Layout.fillWidth: true
            implicitHeight: digitsColumn.implicitHeight + 16
            radius: Theme.radius(8)
            color: Theme.l2
            ColumnLayout {
                id: digitsColumn
                anchors.centerIn: parent
                spacing: 2
                Label {
                    Layout.alignment: Qt.AlignHCenter
                    text: "It should show the same digits:"
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                }
                Label {
                    Layout.alignment: Qt.AlignHCenter
                    text: prompt.request === null ? "" : P.digits(prompt.request.code)
                    color: Theme.t1
                    font.pixelSize: Theme.px(30)
                    font.weight: Font.Medium
                    font.letterSpacing: 2
                }
            }
        }
        Label {
            Layout.fillWidth: true
            visible: prompt.warning !== ""
            text: prompt.warning
            color: Theme.t1
            font.pixelSize: Theme.body
            font.weight: Font.Medium
            wrapMode: Text.WordWrap
        }
        Label {
            Layout.fillWidth: true
            textFormat: Text.StyledText
            text: "<b>Allow</b> only if the digits match and you just asked on that device. <b>Deny</b> turns it down; it "
                  + "can ask again. Esc puts this away: the request waits in Settings → App → Devices."
            color: Theme.t3
            font.pixelSize: Theme.px(12)
            wrapMode: Text.WordWrap
        }
        Label {
            Layout.fillWidth: true
            visible: prompt.problem !== ""
            text: prompt.problem
            color: Theme.bad
            font.pixelSize: Theme.body
            wrapMode: Text.WordWrap
        }
        RowLayout {
            Layout.alignment: Qt.AlignRight
            spacing: 8
            Button {
                id: deny
                text: "Deny"
                onClicked: prompt.answer(false)
                contentItem: Label {
                    text: deny.text
                    color: deny.enabled ? Theme.t1 : Theme.t3
                    font.pixelSize: Theme.body
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    implicitWidth: 84
                    implicitHeight: 34
                    radius: Theme.radius(8)
                    color: deny.hovered ? Theme.l1 : "transparent"
                    border.color: Theme.l3
                }
            }
            Button {
                id: allow
                text: "Allow"
                onClicked: prompt.answer(true)
                contentItem: Label {
                    text: allow.text
                    color: allow.enabled ? "#ffffff" : Theme.t3
                    font.pixelSize: Theme.body
                    font.weight: Font.Medium
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
                background: Rectangle {
                    implicitWidth: 84
                    implicitHeight: 34
                    radius: Theme.radius(8)
                    color: allow.enabled ? (allow.down ? Qt.darker(Theme.accentFill, 1.15) : Theme.accentFill) : Theme.chip
                }
            }
        }
    }
}
