import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A chat nobody is signed in for (the web's `SignedOutRow`): what is missing, and Sign in, which signs in through this
// chat (its page comes as the chat's question). A turn that ended for it (`stopped`) then goes on by itself; signed in from
// anywhere else, it has Go on instead, and a notice goes. Without `back` it is one dim line: an older one.
Item {
    id: strip
    /** `{name, account, title, text}` (`signed_out.rs`). */
    property var what: ({ name: "", title: "", text: "" })
    /** What signs in again and knows whether it is needed (`SignBack.qml`). */
    property var back: null
    /** A turn that ended for it, rather than a notice. */
    property bool stopped: false
    /** How often a turn stopped for it, one try after the other. */
    property int tries: 1
    signal retry()
    signal switchModel()
    signal dismiss()
    readonly property var missing: back === null ? undefined : back.missing[back.which(what)]
    readonly property bool signing: back !== null && back.signing === what.name
    readonly property bool over: missing === false && !signing
    // A notice says nothing until it is known to hold: one from before a sign-in comes again as the chat opens.
    readonly property bool drawn: back !== null && (stopped || missing === true || signing)
    onOverChanged: if (over && !stopped) dismiss()
    implicitHeight: back === null ? line.implicitHeight : drawn ? box.implicitHeight + 26 : 0
    Timer {
        // Signed in from one chat, every other one that says it is signed out stops saying so.
        running: strip.back !== null && strip.missing !== false
        interval: 10000
        repeat: true
        triggeredOnStart: true
        onTriggered: strip.back.look(strip.what)
    }
    Label {
        id: line
        visible: strip.back === null
        width: parent.width
        text: "The chat stopped here" + (strip.tries > 1 ? " " + strip.tries + " times" : "") + ": " + strip.what.title + "."
        color: Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    Rectangle {
        visible: strip.drawn
        objectName: "signed-out"
        anchors.fill: parent
        radius: Theme.radius(10)
        color: Theme.faded(Theme.warnBase, 0.06)
        border.color: Theme.faded(Theme.warnBase, 0.35)
        Accessible.role: Accessible.AlertMessage
        Accessible.name: title.text
        ColumnLayout {
            id: box
            x: 13
            y: 13
            width: parent.width - 26
            spacing: 8
            Label {
                id: title
                Layout.fillWidth: true
                Layout.rightMargin: strip.stopped ? 0 : 32
                text: strip.over ? "This chat stopped while " + strip.what.name + " was signed out" : strip.what.title
                textFormat: Text.PlainText
                color: Theme.t1
                font.pixelSize: Theme.body
                font.weight: Font.Medium
                wrapMode: Text.Wrap
            }
            Label {
                visible: !strip.over
                Layout.fillWidth: true
                text: strip.what.text + (strip.tries > 1 ? " Tried " + strip.tries + " times." : "")
                color: Theme.t2
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8
                StripButton { visible: strip.over; variant: "default"; shape: "play"; text: "Go on"; onClicked: strip.retry() }
                StripButton {
                    visible: !strip.over
                    enabled: !strip.signing
                    variant: "default"
                    shape: "log-in"
                    text: strip.signing ? "Signing in…" : "Sign in"
                    onClicked: strip.back.signIn(strip.what.name, strip.stopped)
                }
                StripButton {
                    visible: strip.stopped && !strip.over
                    variant: "secondary"
                    shape: "rotate-ccw"
                    text: "Retry"
                    onClicked: strip.retry()
                }
                StripButton { shape: "replace"; text: "Switch model"; onClicked: strip.switchModel() }
            }
            Label {
                visible: text !== ""
                Layout.fillWidth: true
                text: strip.back !== null && strip.back.problemOf === strip.what.name ? strip.back.problem : ""
                textFormat: Text.PlainText
                color: Theme.bad
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
        }
        ToolButton {
            id: dismissButton
            visible: !strip.stopped
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.margins: 8
            width: 22
            height: 22
            Accessible.name: "Dismiss"
            onClicked: strip.dismiss()
            contentItem: Item {
                Icon { anchors.centerIn: parent; shape: "x"; size: 14; color: dismissButton.hovered ? Theme.t1 : Theme.t3 }
            }
            background: null
        }
    }
    // A click leaves the keys with the message box; Tab still reaches them.
    component StripButton: AppButton {
        size: "sm"
        variant: "ghost"
        words: Theme.t2
        focusPolicy: Qt.TabFocus
    }
}
