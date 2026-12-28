import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "update.mjs" as Update

// A card at the window's corner when a newer omp-app is out, as the web's update popup (`UpdatePopup.tsx`): for the
// server, Update installs it there (the server restarts with it; this app reconnects by itself) with a bar for the
// download; for this desktop app, Update downloads its package with a bar, Ubuntu asks the password, and the app starts
// again. Later hides that release until the app starts again.
Rectangle {
    id: card
    property var session
    // The releases Later hid, and whether this app's own update was put away or is under way.
    property var dismissed: []
    property string desktopStep: "offer"

    readonly property var updates: Update.parsed(session.serverUpdates)
    readonly property var server: Update.popupState(updates, Update.parsed(session.serverUpdateProgress), dismissed)
    readonly property var desktopProgress: Update.parsed(session.appUpdateProgress)
    readonly property string desktopNewer: desktopStep !== "hidden" ? session.appUpdate : ""
    readonly property bool shown: server.kind !== "none" || desktopNewer !== "" || session.updateProblem !== ""

    visible: shown
    width: 300
    implicitHeight: column.implicitHeight + 24
    radius: Theme.radius(10)
    color: Theme.card
    border.color: Theme.l2
    Accessible.role: Accessible.Grouping
    Accessible.name: "Lantern Bay update"

    function later(version) { dismissed = dismissed.concat([version]) }

    component Bar: Rectangle {
        id: bar
        // 0 to 1, or a negative number before the download says how big it is.
        property real fraction: -1
        Layout.fillWidth: true
        implicitHeight: 6
        radius: 3
        color: Theme.l2
        clip: true
        Accessible.role: Accessible.ProgressBar
        Rectangle {
            id: fill
            height: parent.height
            radius: 3
            color: Theme.accent
            width: bar.fraction < 0 ? parent.width / 3 : parent.width * bar.fraction
            Behavior on width { enabled: bar.fraction >= 0; NumberAnimation { duration: 300 } }
            // Size not known yet: a third of the bar pulses, only while this bar is on screen (`visible` is false
            // under a hidden card too). A running animation draws a frame each vsync: the pulses of the hidden bars
            // kept the whole window redrawing at idle (500 frames a second on a software renderer, Dec 20). An inline
            // component does not share the file's ids, so it does not look at `card`.
            SequentialAnimation on opacity {
                running: bar.fraction < 0 && bar.visible
                loops: Animation.Infinite
                NumberAnimation { to: 0.35; duration: 700 }
                NumberAnimation { to: 1; duration: 700 }
                onRunningChanged: if (!running) fill.opacity = 1
            }
        }
    }

    component CardButton: Button {
        id: button
        property bool primary: false
        implicitHeight: 28
        leftPadding: 12
        rightPadding: 12
        contentItem: Label {
            text: button.text
            color: button.primary ? "#ffffff" : Theme.t1
            opacity: button.enabled ? 1 : 0.5
            font.pixelSize: Theme.px(13)
            horizontalAlignment: Text.AlignHCenter
            verticalAlignment: Text.AlignVCenter
        }
        background: Rectangle {
            radius: Theme.radius(6)
            color: button.primary ? Theme.accentFill : button.hovered ? Theme.l1 : "transparent"
        }
    }

    // The card is solid: a click or a wheel on its text or its edges stays with it, as on the web's popup, rather than
    // reaching the server's row and its menu under it. Under the column, so its buttons and text still get theirs.
    MouseArea {
        anchors.fill: parent
        acceptedButtons: Qt.AllButtons
        hoverEnabled: true
        onWheel: (wheel) => wheel.accepted = true
    }

    ColumnLayout {
        id: column
        anchors.fill: parent
        anchors.margins: 12
        spacing: 6

        // The server's update.
        Label {
            visible: card.server.kind === "offer"
            Layout.fillWidth: true
            text: "Lantern Bay " + card.server.version + " is out."
            font.pixelSize: Theme.px(13)
            font.weight: Font.Medium
            color: Theme.t1
        }
        Label {
            visible: card.server.kind === "offer"
            Layout.fillWidth: true
            wrapMode: Text.Wrap
            text: card.server.reason === null || card.server.reason === undefined
                ? "Update installs it on the server, which restarts with it: every chat reconnects."
                : card.server.reason + " Settings → App → Lantern Bay in the web app says what to run."
            font.pixelSize: Theme.px(12)
            color: Theme.t3
        }
        RowLayout {
            visible: card.server.kind === "offer"
            Layout.alignment: Qt.AlignRight
            CardButton { text: "Later"; onClicked: card.later(card.server.version) }
            CardButton {
                visible: card.server.reason === null
                primary: true
                text: "Update"
                onClicked: card.session.updateServer(card.server.version)
            }
        }
        Label {
            visible: card.server.kind === "downloading"
            Layout.fillWidth: true
            text: "Downloading Lantern Bay " + card.server.version
                + (card.server.fraction === null || card.server.fraction === undefined
                   ? "…" : " (" + Math.round(card.server.fraction * 100) + " %)")
            font.pixelSize: Theme.px(13)
            color: Theme.t1
        }
        Bar {
            visible: card.server.kind === "downloading"
            fraction: card.server.fraction === null || card.server.fraction === undefined ? -1 : card.server.fraction
            Accessible.name: "Downloading Lantern Bay " + card.server.version
        }
        Label {
            visible: card.server.kind === "installing"
            Layout.fillWidth: true
            wrapMode: Text.Wrap
            text: "Installing Lantern Bay " + card.server.version + ": the server restarts, and this app reconnects when it is back."
            font.pixelSize: Theme.px(13)
            color: Theme.t1
        }
        Label {
            visible: card.server.kind === "failed"
            Layout.fillWidth: true
            wrapMode: Text.Wrap
            text: "Lantern Bay " + card.server.version + " did not install"
                + (card.server.detail ? ": " + card.server.detail : ".")
            font.pixelSize: Theme.px(13)
            color: Theme.bad
        }
        CardButton {
            visible: card.server.kind === "failed"
            Layout.alignment: Qt.AlignRight
            text: "Close"
            onClicked: card.later(card.server.version)
        }

        // This desktop app's own update.
        Rectangle {
            visible: card.desktopNewer !== "" && card.server.kind !== "none"
            Layout.fillWidth: true
            Layout.topMargin: 4
            Layout.bottomMargin: 4
            implicitHeight: 1
            color: Theme.l2
        }
        Label {
            visible: card.desktopNewer !== ""
            Layout.fillWidth: true
            wrapMode: Text.Wrap
            text: "This desktop app can update to Lantern Bay " + card.desktopNewer + "."
            font.pixelSize: Theme.px(13)
            color: Theme.t1
        }
        RowLayout {
            visible: card.desktopNewer !== "" && card.desktopStep === "offer"
            Layout.alignment: Qt.AlignRight
            CardButton { text: "Later"; onClicked: card.desktopStep = "hidden" }
            CardButton {
                primary: true
                text: "Update this app"
                onClicked: {
                    card.desktopStep = "installing"
                    card.session.updateApp()
                }
            }
        }
        Label {
            visible: card.desktopNewer !== "" && card.desktopStep === "installing"
            Layout.fillWidth: true
            wrapMode: Text.Wrap
            text: card.desktopProgress !== null
                ? "Downloading it" + (Update.fractionOf(card.desktopProgress) === null ? "…"
                   : " (" + Math.round(Update.fractionOf(card.desktopProgress) * 100) + " %)")
                : "Ubuntu asks your password to install it, then the app starts again."
            font.pixelSize: Theme.px(12)
            color: Theme.t3
        }
        Bar {
            visible: card.desktopNewer !== "" && card.desktopStep === "installing" && card.desktopProgress !== null
            fraction: Update.fractionOf(card.desktopProgress) === null ? -1 : Update.fractionOf(card.desktopProgress)
            Accessible.name: "Downloading Lantern Bay " + card.desktopNewer + " for this app"
        }

        // Why an update did not happen (selectable, with the command to run by hand).
        TextEdit {
            visible: card.session.updateProblem !== ""
            Layout.fillWidth: true
            text: card.session.updateProblem
            font.family: Theme.sans
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.Wrap
            color: Theme.bad
            font.pixelSize: Theme.px(11)
        }
    }

    // A failed update of this app offers it again.
    Connections {
        target: card.session
        function onUpdateProblemChanged() {
            if (card.session.updateProblem !== "" && card.desktopStep === "installing") card.desktopStep = "offer"
        }
    }
}
