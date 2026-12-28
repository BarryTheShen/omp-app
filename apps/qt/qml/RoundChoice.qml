import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// One answer of a round's question, as the web's (`RoundQuestion.tsx`, `Choice`): a wide card with the number its key has,
// its words, and a tick: of each picked where there are several to pick, and of the one answer for the moment before it goes.
AbstractButton {
    id: choice
    required property string label
    property string says: ""
    property bool recommended: false
    property bool several: false
    property bool on: false
    /** Other…: not one of the asker's answers. */
    property bool quiet: false
    required property int at
    objectName: "round-choice"
    text: label
    focusPolicy: Qt.TabFocus
    leftPadding: 15
    rightPadding: 15
    topPadding: 11
    bottomPadding: 11
    Accessible.name: recommended ? label + ", recommended" : label
    Accessible.description: says
    Accessible.checkable: true
    Accessible.checked: on
    HoverHandler { cursorShape: Qt.PointingHandCursor }
    background: Rectangle {
        radius: Theme.radius(12)
        color: choice.on ? Theme.faded(Theme.accentInk, 0.12) : choice.hovered || choice.down ? Theme.l2 : choice.quiet ? "transparent" : Theme.l1
        border.width: choice.visualFocus ? 2 : 1
        border.color: choice.visualFocus ? Theme.accent : choice.on ? Theme.accentInk : choice.hovered ? Theme.l3 : Theme.over(color, Theme.l2)
    }
    contentItem: RowLayout {
        spacing: 12
        Rectangle {
            visible: choice.at <= 9
            implicitWidth: Theme.px(20)
            implicitHeight: Theme.px(20)
            radius: Theme.radius(4)
            color: "transparent"
            border.color: Theme.l3
            Label { anchors.centerIn: parent; text: choice.at; color: Theme.t3; font.family: Theme.mono; font.pixelSize: Theme.px(11) }
        }
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            RowLayout {
                spacing: 8
                Label {
                    Layout.fillWidth: true
                    Layout.maximumWidth: Math.ceil(implicitWidth)
                    text: choice.label
                    textFormat: Text.PlainText
                    color: choice.quiet ? Theme.t2 : Theme.t1
                    font.pixelSize: Theme.title
                    wrapMode: Text.Wrap
                }
                Label {
                    visible: choice.recommended
                    text: "Recommended"
                    color: Theme.accentInk
                    font.pixelSize: Theme.px(11)
                    leftPadding: 6
                    rightPadding: 6
                    topPadding: 2
                    bottomPadding: 2
                    background: Rectangle { radius: Theme.radius(4); color: Theme.l2 }
                }
                Item { Layout.fillWidth: true }
            }
            Label {
                Layout.fillWidth: true
                visible: text !== ""
                text: choice.says
                textFormat: Text.PlainText
                color: Theme.t3
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
            }
        }
        Icon {
            visible: choice.on || (choice.several && !choice.quiet)
            shape: choice.on ? "circle-check" : "circle"
            size: 20
            color: choice.on ? Theme.accentInk : Theme.t3
        }
    }
}
