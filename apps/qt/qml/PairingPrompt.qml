import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "pairing.mjs" as P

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
    property bool pending: false
    readonly property var request: {
        for (const each of requests) {
            if (putAway[each.id] !== true) return each
        }
        return null
    }
    readonly property string warning: request === null ? "" : (P.panelWarning(request) || "")

    onRequestsChanged: {
        pending = false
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
    Connections {
        target: prompt.session
        function onPairingProblemChanged() {
            if (prompt.session.pairingProblem !== "") prompt.pending = false
        }
    }

    function answer(allow) {
        if (request === null) return
        pending = true
        session.answerPairing(request.id, allow)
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
    Overlay.modal: Rectangle { color: "#99000000" }
    background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }

    contentItem: ColumnLayout {
        Accessible.role: Accessible.Dialog
        Accessible.name: "A device wants to pair"
        spacing: 12
        Label {
            text: "A device wants to pair"
            color: Theme.t1
            font.pixelSize: Theme.px(18)
            font.weight: Font.DemiBold
        }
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
            visible: prompt.session.pairingProblem !== ""
            text: prompt.session.pairingProblem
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
                enabled: !prompt.pending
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
                enabled: !prompt.pending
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
