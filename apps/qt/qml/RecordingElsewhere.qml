import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Over a box whose microphone was pressed while the app's one recording belongs to another box (the web's
// `RecordingElsewhere.tsx`): where that is, with the way there, and Stop, which keeps it in Recent recordings and frees
// the microphone.
Rectangle {
    id: elsewhere
    signal closed()
    readonly property var voice: Recording.voice
    implicitHeight: row.implicitHeight + 14
    radius: Theme.radius(6)
    color: Theme.l1
    border.color: Theme.l2
    Accessible.role: Accessible.StaticText
    Accessible.name: "Recording elsewhere"
    RowLayout {
        id: row
        anchors.fill: parent
        anchors.leftMargin: 11
        anchors.rightMargin: 11
        spacing: 8
        Label {
            Layout.fillWidth: true
            text: (elsewhere.voice.phase === "recording" || elsewhere.voice.phase === "starting" ? "You are recording" : "A recording waits")
                + " in " + Recording.words() + "."
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        AppButton {
            visible: elsewhere.voice.place !== ""
            size: "xs"
            variant: "outline"
            text: "Go there"
            onClicked: {
                elsewhere.closed()
                Recording.wanted(elsewhere.voice.place, elsewhere.Window.window)
            }
        }
        AppButton {
            id: stop
            size: "xs"
            variant: "ghost"
            text: "Stop it"
            ToolTip.visible: hovered
            ToolTip.delay: Theme.tipDelay
            ToolTip.text: "It stays in Recent recordings"
            onClicked: {
                elsewhere.closed()
                elsewhere.voice.stop(false, true)
            }
        }
        RemoveButton { label: "Close"; onClicked: elsewhere.closed() }
    }
}
