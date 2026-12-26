import QtQuick
import QtQuick.Controls
import app.omp.desktop

// A pill over the message box, as the web's (`TodoPill`, `AgentsPill`): an icon (or the dot of something that runs) and
// its words in 12 px on one line, in a rounded frame.
AbstractButton {
    id: pill
    property string shape: ""
    /** The dot in the icon's place while it runs. */
    property bool running: false
    /** The part that is never cut, before the words. */
    property string lead: ""
    property real widest: 320
    /** It says that something waits on you. */
    property bool warns: false
    implicitHeight: Theme.px(warns ? 26 : 24)
    implicitWidth: Math.min(widest, Math.ceil(face.implicitWidth) + 2 * leftPadding)
    leftPadding: warns ? 13 : 10
    rightPadding: leftPadding
    topPadding: 0
    bottomPadding: 0
    focusPolicy: Qt.TabFocus
    contentItem: Item {
        implicitWidth: face.implicitWidth
        Row {
            id: face
            anchors.verticalCenter: parent.verticalCenter
            spacing: 6
            readonly property color ink: pill.warns ? Theme.warn : pill.hovered || pill.down ? Theme.t1 : Theme.t2
            Rectangle { id: dot; anchors.verticalCenter: parent.verticalCenter; visible: pill.running; width: 6; height: 6; radius: 3; color: Theme.live }
            Icon { id: icon; anchors.verticalCenter: parent.verticalCenter; visible: !pill.running && pill.shape !== ""; shape: pill.shape; size: 14; color: face.ink }
            Label { id: leadWords; anchors.verticalCenter: parent.verticalCenter; visible: text !== ""; text: pill.lead; color: face.ink; font.pixelSize: Theme.small }
            Label {
                anchors.verticalCenter: parent.verticalCenter
                visible: text !== ""
                readonly property real before: (pill.running ? dot.width : icon.width) + 6 + (leadWords.visible ? leadWords.width + 6 : 0)
                width: Math.min(Math.ceil(implicitWidth), pill.widest - 2 * pill.leftPadding - before)
                text: pill.text
                textFormat: Text.PlainText
                elide: Text.ElideRight
                maximumLineCount: 1
                color: face.ink
                font.pixelSize: Theme.small
                font.weight: pill.warns ? Font.Medium : Font.Normal
            }
        }
    }
    background: Rectangle {
        radius: height / 2
        readonly property bool lit: pill.hovered || pill.down
        color: pill.warns ? Theme.faded(Theme.warnBase, lit ? 0.15 : 0.1) : lit ? Theme.l1 : "transparent"
        border.color: pill.visualFocus ? Theme.accent : pill.warns ? Theme.faded(Theme.warnBase, 0.4) : Theme.l2
    }
}
