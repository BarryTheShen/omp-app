import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "vendor/authority.mjs" as Q

// Your own words under what a chat posted, as the web's (`EntryQuotes.tsx`): the chat only named the place, and the server
// looked them up there. Each on a card as your own entries have; a press goes to where they stand.
ColumnLayout {
    id: list
    /** `[{ thread?, entry?, chat?, title, at, question?, later?, words }]`: words null, they are not kept any more. */
    required property var quotes
    signal threadWanted(string id, var entry)
    signal chatWanted(string id)
    spacing: 6
    Accessible.role: Accessible.List
    Accessible.name: "Your words"

    Repeater {
        model: list.quotes
        delegate: AbstractButton {
            id: card
            required property var modelData
            readonly property bool opens: modelData.thread !== undefined || modelData.chat !== undefined
            readonly property string head: Q.quoteHead(modelData)
            readonly property string words: Q.quoteWords(modelData)
            objectName: "quote"
            Layout.fillWidth: true
            padding: 6
            leftPadding: 10
            rightPadding: 10
            enabled: opens
            activeFocusOnTab: true
            Accessible.name: head + ", " + words
            Keys.onReturnPressed: clicked()
            Keys.onEnterPressed: clicked()
            onClicked: {
                if (modelData.thread !== undefined) list.threadWanted(modelData.thread, modelData.entry)
                else list.chatWanted(modelData.chat)
            }
            HoverHandler { cursorShape: card.opens ? Qt.PointingHandCursor : Qt.ArrowCursor }
            background: Rectangle {
                radius: Theme.radius(8)
                color: card.hovered && card.opens ? Theme.l2 : Theme.l1
                border.width: card.visualFocus ? 2 : 0
                border.color: Theme.accent
            }
            contentItem: Column {
                spacing: 2
                Label {
                    width: parent.width
                    text: card.head
                    textFormat: Text.PlainText
                    color: Theme.t3
                    font.pixelSize: Theme.px(12)
                    wrapMode: Text.Wrap
                }
                Label {
                    width: parent.width
                    text: card.words
                    textFormat: Text.PlainText
                    color: card.modelData.words === null ? Theme.t3 : Theme.t1
                    font.pixelSize: Theme.px(13)
                    wrapMode: Text.Wrap
                }
            }
        }
    }
}
