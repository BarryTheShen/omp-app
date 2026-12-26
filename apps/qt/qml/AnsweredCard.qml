import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "mdblocks.mjs" as Md

// Questions of a thread that have their answer (`T.answeredCard`): each in its own words with what went to the chat, on a
// quiet card, so a finished ask never outshouts one that still waits (the web's `Answered` in `WorkbenchPanel.tsx`).
Rectangle {
    id: card
    required property var said
    /** Why they did not reach the chat; "" for none. */
    property string problem: ""
    implicitHeight: body.implicitHeight + 22
    radius: Theme.radius(8)
    color: Theme.l1
    border.color: Theme.over(Theme.l1, Theme.l2)
    Accessible.name: "Answered questions"
    ColumnLayout {
        id: body
        x: 13
        y: 11
        width: parent.width - 26
        spacing: 12
        RowLayout {
            spacing: 6
            Icon { shape: "circle-check"; size: 14; color: Theme.ok }
            Label { text: card.said.heading; color: Theme.t2; font.pixelSize: Theme.px(12); font.weight: Font.Medium }
        }
        Repeater {
            model: card.said.lines
            ColumnLayout {
                required property var modelData
                Layout.fillWidth: true
                spacing: 2
                Label { Layout.fillWidth: true; text: modelData.question; color: Theme.t3; font.pixelSize: Theme.px(12); wrapMode: Text.Wrap }
                Label { Layout.fillWidth: true; text: modelData.said; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                Label {
                    Layout.fillWidth: true
                    visible: modelData.note !== null
                    textFormat: Text.StyledText
                    text: (modelData.ahead ? "" : "<font color=\"" + Theme.t3 + "\">Note: </font>") + Md.escapeHtml(modelData.note ?? "").replace(/\n/g, "<br/>")
                    color: Theme.t2
                    font.pixelSize: Theme.px(13)
                    wrapMode: Text.Wrap
                }
            }
        }
        Label {
            Layout.fillWidth: true
            visible: card.problem !== ""
            text: card.problem
            color: Theme.bad
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
    }
}
