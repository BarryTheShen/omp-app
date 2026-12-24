import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "connection.mjs" as Connection

Item {
    id: banner
    property string connectionState: ""
    property bool windowActive: false
    property bool initialized: false
    property bool recovering: false
    property double disconnectedAt: -1
    property double returnedAt: -1
    property double now: Date.now()
    readonly property double downFor: disconnectedAt < 0 ? 0 : now - disconnectedAt
    readonly property var sinceReturn: returnedAt < 0 ? null : now - returnedAt
    readonly property var mappedState: recovering && (connectionState === "offline" || connectionState === "connecting")
                                      ? { state: "reconnecting" } : { state: connectionState }
    readonly property var info: Connection.connectionBanner(mappedState, downFor, sinceReturn)

    signal reconnectRequested()
    signal changeServerRequested()

    function refresh() { now = Date.now() }
    onConnectionStateChanged: {
        if (connectionState === "offline") {
            if (!recovering) disconnectedAt = Date.now()
            recovering = true
        } else if (connectionState === "connected" || connectionState === "unpaired"
                   || connectionState === "pairing" || connectionState === "starting") {
            recovering = false
            disconnectedAt = -1
        }
        refresh()
    }
    onWindowActiveChanged: {
        if (initialized && windowActive) returnedAt = Date.now()
        refresh()
    }
    Component.onCompleted: {
        if (connectionState === "offline") {
            recovering = true
            disconnectedAt = Date.now()
        }
        refresh()
        initialized = true
    }

    Timer {
        interval: 100
        repeat: true
        running: banner.recovering
        onTriggered: banner.refresh()
    }

    visible: info !== null
    width: Math.min(parent ? parent.width - 32 : 720, 720)
    height: visible ? contents.implicitHeight + 16 : 0
    Accessible.role: info !== null && info.kind === "reconnecting" ? Accessible.StatusBar : Accessible.AlertMessage
    Accessible.name: info === null ? "" : info.words

    Rectangle {
        anchors.fill: parent
        radius: Theme.radius(8)
        color: Theme.pop
        border.color: Theme.l3
    }
    RowLayout {
        id: contents
        anchors.fill: parent
        anchors.margins: 8
        spacing: 8
        Rectangle {
            Layout.preferredWidth: 6
            Layout.preferredHeight: 6
            radius: 3
            color: banner.info !== null && banner.info.kind === "reconnecting" ? Theme.warnBase : Theme.badBase
        }
        Label {
            Layout.fillWidth: true
            Layout.minimumWidth: 80
            text: banner.info === null ? "" : banner.info.words
            color: Theme.t1
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        PanelButton {
            visible: banner.info !== null && banner.info.buttons.indexOf("Reconnect now") !== -1
            text: "Reconnect now"
            raised: true
            tiny: true
            onClicked: banner.reconnectRequested()
        }
        PanelButton {
            visible: banner.info !== null && banner.info.buttons.indexOf("Reload") !== -1
            text: "Reload"
            raised: true
            tiny: true
            onClicked: banner.reconnectRequested()
        }
        PanelButton {
            visible: banner.info !== null && banner.info.buttons.indexOf("Change server") !== -1
            text: "Change server"
            tiny: true
            onClicked: banner.changeServerRequested()
        }
    }
}
