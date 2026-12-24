import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "update.mjs" as Update

// Settings → App → omp-app, as the web's `AppVersionSection.tsx`: the release the server runs and this app's own, a
// newer server release with Update server (asked first: the server restarts), its download and install, Go back to the
// release before, Look for a newer release, and this app's own update. The server's releases are the ones the app
// follows already (`serverUpdates`, `serverUpdateProgress`; the update card shows them too), read again when the tab
// opens and when asked.
ColumnLayout {
    id: section
    property string serverVersion: ""
    property var checked: null
    property bool looking: false
    property bool busy: false
    /** The release Update server or Go back asked to install, while it is asked; empty otherwise. */
    property string confirming: ""

    readonly property PortCalls calls: PortCalls {}
    readonly property var followed: Update.parsed(session.serverUpdates)
    // The newer of the two reads: the one the app follows, or the one this section asked for.
    readonly property var updates: checked === null ? followed
        : followed === null || (checked.checkedAt || "") >= (followed.checkedAt || "") ? checked : followed
    readonly property var progress: Update.parsed(session.serverUpdateProgress)
    readonly property var phase: Update.popupState(updates, progress, [])
    readonly property bool jobOn: progress !== null || (updates !== null && updates.job !== null)
    readonly property var last: updates === null ? null : updates.last

    function versionWords(version) {
        return version === "dev" || version === "0.0.0" ? "a development build of omp-app" : "omp-app " + version
    }
    function dayOf(at) {
        return new Date(at).toLocaleDateString(Qt.locale("en_US"), "MMM d")
    }
    function timeOf(at) {
        return new Date(at).toLocaleTimeString(Qt.locale("en_US"), "h:mm AP")
    }
    function read(check) {
        if (check) looking = true
        calls.call("A0.app", "appUpdates", check ? { check: true } : {}, (answer) => {
            section.checked = answer
            section.looking = false
        }, () => { section.looking = false })
    }
    Component.onCompleted: {
        calls.call("A0.app", "serverInfo", {}, (answer) => { section.serverVersion = answer.serverVersion }, () => {})
        read(false)
    }

    spacing: 0

    Label {
        Layout.topMargin: 24
        text: "omp-app"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.topMargin: 8
        Layout.fillWidth: true
        text: section.serverVersion === "" ? " " : "This server runs " + section.versionWords(section.serverVersion) + "."
        color: Theme.t2
        font.pixelSize: Theme.body
    }
    Label {
        visible: session.appVersion !== ""
        Layout.topMargin: 4
        Layout.fillWidth: true
        text: "This desktop app is " + section.versionWords(session.appVersion) + "."
        color: Theme.t2
        font.pixelSize: Theme.body
    }
    // A newer release for the server.
    RowLayout {
        visible: section.updates !== null && section.phase.kind === "offer"
        Layout.fillWidth: true
        Layout.topMargin: 8
        spacing: 16
        Label {
            Layout.fillWidth: true
            text: section.phase.kind !== "offer" ? ""
                  : "omp-app " + section.phase.version + " is out"
                    + (section.updates.latest === null || !section.updates.latest.at ? "" : " (" + section.dayOf(section.updates.latest.at) + ")") + "."
            color: Theme.t1
            font.pixelSize: Theme.body
            wrapMode: Text.Wrap
        }
        AppButton {
            visible: section.phase.kind === "offer" && section.updates.install.possible
            size: "sm"
            variant: "outline"
            enabled: !section.jobOn && section.confirming === ""
            text: "Update server"
            onClicked: section.confirming = section.phase.version
        }
    }
    // A server that cannot install it itself: why, and the command to run there.
    ColumnLayout {
        visible: section.phase.kind === "offer" && section.updates !== null && !section.updates.install.possible
        Layout.fillWidth: true
        spacing: 4
        Label {
            Layout.fillWidth: true
            text: section.updates === null || section.updates.install.possible ? ""
                  : (section.updates.install.reason || "") + (section.updates.install.command ? " Run on the server's computer:" : "")
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        CommandLine {
            visible: section.updates !== null && !!section.updates.install.command
            text: section.updates === null || !section.updates.install.command ? "" : section.updates.install.command
        }
    }
    // The newest already.
    Label {
        visible: section.updates !== null && section.phase.kind === "none" && !section.jobOn && (section.updates.latest !== null || section.updates.checkProblem !== undefined)
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: section.updates === null ? ""
              : section.updates.checkProblem ? section.updates.checkProblem
              : "This is the newest release" + (section.updates.checkedAt ? ", as of " + section.timeOf(section.updates.checkedAt) : "") + "."
        color: section.updates !== null && section.updates.checkProblem ? Theme.bad : Theme.t3
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
    }
    // The server's update under way, or how it ended.
    Label {
        visible: section.phase.kind === "downloading" || section.phase.kind === "installing" || section.phase.kind === "failed"
        Layout.fillWidth: true
        text: section.phase.kind === "downloading"
              ? "Downloading omp-app " + section.phase.version
                + (section.phase.fraction === null || section.phase.fraction === undefined ? "…" : " (" + Math.round(section.phase.fraction * 100) + " %)")
              : section.phase.kind === "installing"
                ? "Installing omp-app " + section.phase.version + ": the server restarts, and this app reconnects when it is back."
                : section.phase.kind === "failed"
                  ? "omp-app " + section.phase.version + " did not install" + (section.phase.detail ? ": " + section.phase.detail : ".")
                  : ""
        color: section.phase.kind === "failed" ? Theme.bad : Theme.t1
        font.pixelSize: Theme.body
        wrapMode: Text.Wrap
        Accessible.role: Accessible.StatusBar
    }
    // The release before: Go back to it.
    RowLayout {
        visible: section.last !== null && section.last !== undefined
        Layout.fillWidth: true
        spacing: 12
        Label {
            Layout.fillWidth: true
            text: section.last ? "Updated from omp-app " + section.last.from + " on " + section.dayOf(section.last.at) + "." : ""
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        SettingRow.Plain {
            visible: section.updates !== null && section.updates.install.possible
            outlined: true
            enabled: !section.jobOn
            text: section.last ? "Go back to " + section.last.from : ""
            onClicked: section.confirming = section.last.from
        }
    }
    // Asked first: the server restarts with the release.
    Rectangle {
        visible: section.confirming !== ""
        Layout.fillWidth: true
        Layout.topMargin: 8
        implicitHeight: confirmColumn.implicitHeight + 24
        radius: Theme.radius(6)
        color: Theme.l1
        border.color: Theme.l2
        Accessible.role: Accessible.Dialog
        Accessible.name: "Install omp-app"
        ColumnLayout {
            id: confirmColumn
            x: 12
            y: 12
            width: parent.width - 24
            spacing: 8
            Label { text: "Install omp-app " + section.confirming + " on the server now?"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "The server restarts with it: every chat reconnects, and opening a chat is slow for about a minute."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
            RowLayout {
                spacing: 8
                AppButton {
                    size: "sm"
                    variant: "default"
                    enabled: !section.busy
                    text: "Install omp-app " + section.confirming
                    onClicked: {
                        session.updateServer(section.confirming)
                        section.confirming = ""
                    }
                }
                AppButton { size: "sm"; variant: "ghost"; enabled: !section.busy; text: "Cancel"; onClicked: section.confirming = "" }
            }
        }
    }
    // This desktop app's own update.
    ColumnLayout {
        visible: session.appUpdate !== ""
        Layout.fillWidth: true
        Layout.topMargin: 8
        spacing: 4
        RowLayout {
            Layout.fillWidth: true
            spacing: 16
            Label {
                Layout.fillWidth: true
                text: "This desktop app can update to omp-app " + session.appUpdate + "."
                color: Theme.t1
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            AppButton {
                visible: session.appUpdateProgress === ""
                size: "sm"
                variant: "outline"
                text: "Update this app"
                onClicked: session.updateApp()
            }
        }
        Label {
            visible: session.appUpdateProgress !== ""
            Layout.fillWidth: true
            text: "Downloading omp-app " + session.appUpdate + "; Ubuntu asks your password to install it, then the app restarts."
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
            Accessible.role: Accessible.StatusBar
        }
    }
    TextEdit {
        visible: session.updateProblem !== ""
        Layout.fillWidth: true
        Layout.topMargin: 8
        text: session.updateProblem
        font.family: Theme.sans
        readOnly: true
        selectByMouse: true
        wrapMode: TextEdit.Wrap
        color: Theme.bad
        font.pixelSize: Theme.small
    }
    AppButton {
        // Its words in line with the section's.
        Layout.leftMargin: -8
        Layout.topMargin: 8
        visible: section.updates !== null
        size: "sm"
        variant: "ghost"
        words: Theme.t3
        enabled: !section.looking
        text: section.looking ? "Looking…" : "Look for a newer release"
        onClicked: section.read(true)
    }

    // A command to copy, selected whole by one click.
    component CommandLine: Rectangle {
        property alias text: commandText.text
        Layout.fillWidth: true
        implicitHeight: commandText.implicitHeight + 12
        radius: Theme.radius(6)
        color: Theme.l1
        TextEdit {
            id: commandText
            x: 8
            y: 6
            width: parent.width - 16
            readOnly: true
            selectByMouse: true
            wrapMode: TextEdit.WrapAnywhere
            color: Theme.t2
            font.family: Theme.mono
            font.pixelSize: Theme.px(12)
            onActiveFocusChanged: if (activeFocus) selectAll()
        }
    }
}
