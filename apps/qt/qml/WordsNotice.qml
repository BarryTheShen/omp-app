import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/authority.mjs" as Q

// Says that the server checks the person's words with something else than before, as the web's `WordsNotice.tsx`: until
// they say that they set the app up anew there, or for this run once it is put away.
Rectangle {
    id: notice
    /** What the server checks them with now, when it is another than this computer knows; "" when it is not. */
    required property string other
    /** The one that was put away: for this run, or until it is replaced once more. */
    property string away: ""
    signal taken()

    objectName: "words-notice"
    visible: other !== "" && other !== away
    implicitHeight: contents.implicitHeight + 16
    radius: Theme.radius(8)
    color: Theme.pop
    border.color: Theme.l3
    Accessible.role: Accessible.AlertMessage
    Accessible.name: "Your words"
    Accessible.description: Q.WORDS_MARK_CHANGED

    ColumnLayout {
        id: contents
        x: 14
        y: 8
        width: parent.width - 20
        spacing: 6
        RowLayout {
            Layout.fillWidth: true
            spacing: 10
            Rectangle {
                Layout.alignment: Qt.AlignTop
                Layout.topMargin: 11
                implicitWidth: 6
                implicitHeight: 6
                radius: 3
                color: Theme.badBase
            }
            Label {
                Layout.fillWidth: true
                Layout.topMargin: 4
                text: Q.WORDS_MARK_CHANGED
                color: Theme.t1
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
            AppButton {
                Layout.alignment: Qt.AlignTop
                size: "sm"
                variant: "ghost"
                shape: "x"
                Accessible.name: "Dismiss"
                onClicked: notice.away = notice.other
            }
        }
        AppButton {
            Layout.leftMargin: 16
            Layout.bottomMargin: 2
            size: "sm"
            variant: "secondary"
            text: "I set it up anew"
            onClicked: notice.taken()
        }
    }
}
