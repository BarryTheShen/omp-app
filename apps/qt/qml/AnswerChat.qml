import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/round.mjs" as R

// On top of a chat's open threads, as the web's (`AnswerQuestions.tsx`, `AnswerChat`): what it asks, one question at a
// time, and apart what the person has to do themselves first.
ColumnLayout {
    id: part
    /** How many questions wait, by what they need (`T.questionsIn`). */
    required property var counts
    property bool offered: true
    /** "answer" or "toDo". */
    signal wanted(string asks)
    readonly property var offer: R.chatOffer(Object.assign({}, counts, { do: 0 }), true)
    visible: offered && (offer !== null || counts.do > 0)
    spacing: 4

    AbstractButton {
        id: answers
        objectName: "answer-chat"
        Layout.fillWidth: true
        visible: part.offer !== null
        focusPolicy: Qt.TabFocus
        text: part.offer?.title ?? ""
        Accessible.name: text + ", " + (part.offer?.from ?? "")
        leftPadding: 13
        rightPadding: 13
        topPadding: 9
        bottomPadding: 9
        HoverHandler { cursorShape: Qt.PointingHandCursor }
        onClicked: part.wanted("answer")
        background: Rectangle {
            radius: Theme.radius(8)
            color: Theme.faded(Theme.warnBase, answers.hovered || answers.down ? 0.25 : 0.15)
            border.color: answers.visualFocus ? Theme.accent : Theme.faded(Theme.warnBase, 0.4)
        }
        contentItem: RowLayout {
            spacing: 10
            Icon { shape: "message-circle-question-mark"; size: 16; color: Theme.warn }
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 0
                Label { Layout.fillWidth: true; text: answers.text; color: Theme.warn; font.pixelSize: Theme.body; font.weight: Font.Medium; elide: Text.ElideRight }
                Label { Layout.fillWidth: true; text: part.offer?.from ?? ""; color: Theme.t2; font.pixelSize: Theme.small; elide: Text.ElideRight }
            }
            Icon { shape: "chevron-right"; size: 16; color: Theme.warn }
        }
    }
    PanelButton {
        objectName: "do-chat"
        visible: part.counts.do > 0
        text: R.thingsToDo(part.counts.do)
        trailing: "chevron-right"
        words: Theme.t2
        onClicked: part.wanted("toDo")
    }
}
