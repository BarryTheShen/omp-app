import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// omp's own question that stops its chat, as one of a round (the web's `OmpQuestion` in `QuestionRound.tsx`): on the card it
// has everywhere, which answers it.
FocusScope {
    id: page
    required property var round
    required property var item
    /** As it was made: another one is on the screen a moment before this page goes. */
    property var held: item
    Component.onCompleted: held = item
    property bool busy: false
    property string error: ""
    function rest() { nowhere.forceActiveFocus() }
    function takeKeys() { rest() }
    Item { id: nowhere; focus: true }

    ColumnLayout {
        anchors.fill: parent
        spacing: 0
        ColumnLayout {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.leftMargin: 20
            Layout.rightMargin: 20
            Layout.bottomMargin: 16
            spacing: 12
            Label {
                id: whose
                Layout.fillWidth: true
                text: (page.held.title || "A new chat") + " waits for this"
                textFormat: Text.PlainText
                color: Theme.t3
                font.pixelSize: Theme.body
                elide: Text.ElideRight
            }
            AskCard {
                Layout.fillWidth: true
                request: page.held.request
                busy: page.busy
                error: page.error
                maxHeight: page.height - whose.implicitHeight - 28 - (foot.visible ? foot.implicitHeight + 17 : 0)
                onAnswered: (answer) => {
                    page.busy = true
                    page.error = ""
                    page.round.run.answerOmp(page.held, page.held.request.id, answer).catch((failure) => {
                        page.busy = false
                        page.error = "Not sent: " + failure.message
                    })
                }
            }
            Item { Layout.fillHeight: true }
        }
        Rectangle { visible: foot.visible; Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        RowLayout {
            id: foot
            visible: (page.round.state.round?.left.length ?? 0) > 1
            Layout.leftMargin: 12
            Layout.topMargin: 8
            Layout.bottomMargin: 8
            AppButton { variant: "ghost"; words: Theme.t2; focusPolicy: Qt.TabFocus; text: "At the end"; onClicked: page.round.run.toTheEnd() }
        }
    }
}
