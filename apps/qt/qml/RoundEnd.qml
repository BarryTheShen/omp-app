import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/round.mjs" as R

// The end of a round, as the web's (`RoundEnd.tsx`): "All done", how many there were and how long they took, and paper
// falling.
FocusScope {
    id: page
    /** The round as it ended (`Round` of `vendor/round.mjs`); another by the time this page goes. */
    required property var round
    /** It asked one chat's questions. */
    property bool oneChat: false
    /** How many things the person has to do themselves are left. */
    property int toDo: 0
    signal toDoWanted()
    signal done()
    property var says: R.endWords(round, oneChat)
    Component.onCompleted: says = says
    function rest() { doneKey.forceActiveFocus() }
    function takeKeys() { rest() }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.margins: 24
            spacing: 8
            Item { Layout.fillHeight: true }
            Rectangle {
                id: circle
                visible: page.says.cheer
                Layout.alignment: Qt.AlignHCenter
                Layout.bottomMargin: 12
                implicitWidth: 80
                implicitHeight: 80
                radius: 40
                color: Theme.accentFill
                Icon { anchors.centerIn: parent; shape: "check"; size: 40; color: "#ffffff" }
                NumberAnimation on scale { from: 0.5; to: 1; duration: 300; easing.type: Easing.OutCubic }
                NumberAnimation on opacity { from: 0; to: 1; duration: 300 }
            }
            Label {
                objectName: "round-end"
                Layout.fillWidth: true
                text: page.says.title
                color: page.says.cheer ? Theme.t1 : Theme.t2
                font.pixelSize: Theme.px(24)
                font.weight: Font.DemiBold
                horizontalAlignment: Text.AlignHCenter
                wrapMode: Text.Wrap
            }
            Said { text: page.says.line ?? ""; color: Theme.t2 }
            Said { text: page.says.away ?? ""; color: Theme.t3 }
            Item { Layout.fillHeight: true }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        RowLayout {
            Layout.fillWidth: true
            Layout.margins: 8
            Layout.leftMargin: 12
            Layout.rightMargin: 12
            AppButton {
                visible: page.toDo > 0
                variant: "ghost"
                words: Theme.t2
                focusPolicy: Qt.TabFocus
                text: R.thingsToDo(page.toDo) + " ›"
                Accessible.name: R.thingsToDo(page.toDo)
                onClicked: page.toDoWanted()
            }
            Item { Layout.fillWidth: true }
            AppButton {
                id: doneKey
                focus: true
                leftPadding: 20
                rightPadding: 20
                text: "Done"
                onClicked: page.done()
            }
        }
    }
    Loader {
        anchors.fill: parent
        anchors.topMargin: -page.y
        active: page.says.cheer
        sourceComponent: Confetti {}
    }

    component Said: Label {
        Layout.fillWidth: true
        visible: text !== ""
        font.pixelSize: Theme.body
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
    }
}
