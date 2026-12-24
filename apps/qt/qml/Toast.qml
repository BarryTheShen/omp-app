import QtQuick
import QtQuick.Controls
import app.omp.desktop

// omp's status line as the web draws a toast (`Toast.tsx`, Tern's times): above the message box, centred, one at a time
// (a newer one takes its place and its time), a dot in its tone's colour; 2.2 s for a success and 5.2 s for anything
// else, then a 260 ms fade, then `done` with its id. It floats, so nothing moves when it comes or goes.
Rectangle {
    id: toast
    /** `{id, text, tone}`, or null. */
    property var shown: null
    signal done(int id)
    visible: shown !== null && shown !== undefined
    width: Math.min(words.implicitWidth + 44, 560)
    height: words.height + 16
    radius: Theme.radius(12)
    color: Theme.pop
    border.color: Theme.l3
    opacity: leaving ? 0 : 1
    Behavior on opacity { NumberAnimation { duration: toast.leaving ? 260 : 150 } }
    property bool leaving: false
    Accessible.role: Accessible.AlertMessage
    Accessible.name: shown ? shown.text : ""

    readonly property int shownMs: shown && shown.tone === "success" ? 2200 : 5200
    onShownChanged: {
        leaving = false
        if (shown) {
            fadeAfter.restart()
            doneAfter.restart()
        }
    }
    Timer { id: fadeAfter; interval: toast.shownMs; onTriggered: toast.leaving = true }
    Timer { id: doneAfter; interval: toast.shownMs + 260; onTriggered: if (toast.shown) toast.done(toast.shown.id) }
    // Solid, as the web's (`pointer-events-auto`): a click or a wheel on it does not reach the transcript under it.
    MouseArea {
        anchors.fill: parent
        enabled: toast.visible
        acceptedButtons: Qt.AllButtons
        onWheel: (wheel) => wheel.accepted = true
    }

    Rectangle {
        x: 14
        anchors.verticalCenter: parent.verticalCenter
        width: 6
        height: 6
        radius: 3
        color: !toast.shown ? "transparent"
            : toast.shown.tone === "success" ? Theme.c["ok"]
            : toast.shown.tone === "warning" ? Theme.c["warn"]
            : toast.shown.tone === "error" ? Theme.badBase
            : Theme.accentInk
    }
    Label {
        id: words
        x: 28
        anchors.verticalCenter: parent.verticalCenter
        width: Math.min(Math.ceil(implicitWidth), 560 - 44)
        text: toast.shown ? toast.shown.text : ""
        wrapMode: Text.Wrap
        maximumLineCount: 2
        elide: Text.ElideRight
        color: Theme.t1
        font.pixelSize: Theme.px(13)
    }
}
