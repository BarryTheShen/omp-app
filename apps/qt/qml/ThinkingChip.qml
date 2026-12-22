import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// omp's thinking level for the chat's model, as the web app's (`ThinkingMenu.tsx`): a chip with the level; it opens
// the levels omp offers for the model, read each time it opens.
ToolButton {
    id: chip
    objectName: "thinking"
    required property var session
    /** A box short of room (below 22rem, as the web's): the brain only. */
    property bool compact: false
    readonly property var levels: {
        try {
            return session.levels === "" ? null : JSON.parse(session.levels)
        } catch (error) {
            return null
        }
    }
    visible: session.thinking !== ""
    // The web's `sm` ghost button: 28 px, 10 px aside, 0.8rem type (12.8 px, drawn at 13).
    implicitHeight: 28
    leftPadding: 10
    rightPadding: 10
    Accessible.name: "Thinking: " + session.thinking
    ToolTip.visible: hovered && !popup.visible
    ToolTip.text: "Thinking"
    // The web's chip: a brain, then the level.
    contentItem: Row {
        spacing: 6
        Icon { anchors.verticalCenter: parent.verticalCenter; shape: "brain"; size: 14; color: chip.hovered ? Theme.t1 : Theme.t2 }
        Label {
            visible: !chip.compact
            anchors.verticalCenter: parent.verticalCenter
            text: chip.session.thinking
            color: chip.hovered ? Theme.t1 : Theme.t2
            font.pixelSize: Math.round(12.8 * Theme.rem)
        }
    }
    background: Rectangle { radius: Theme.radius(6); color: chip.hovered || popup.visible ? Theme.l1 : "transparent" }
    onClicked: popup.visible ? popup.close() : popup.open()

    Popup {
        id: popup
        objectName: "thinking-menu"
        y: -height - 6
        // Inside the window (see the model menu).
        margins: 8
        width: 180
        padding: 6
        onOpened: chip.session.readThinkingLevels()
        background: Rectangle { radius: Theme.radius(10); color: Theme.card; border.color: Theme.l3 }
        contentItem: ColumnLayout {
            spacing: 2
            Label {
                leftPadding: 6
                text: "Thinking"
                color: Theme.t3
                font.pixelSize: Theme.px(11)
                font.weight: Font.Medium
            }
            Label {
                visible: chip.levels === null || chip.levels.length === 0
                leftPadding: 6
                text: chip.levels === null ? "Reading the levels…" : "This model has no thinking levels."
                WaitProbe { name: "models: thinking levels"; screen: "chat"; waiting: chip.levels === null }
                color: Theme.t3
                font.pixelSize: Theme.px(12)
            }
            Repeater {
                model: chip.levels || []
                delegate: Rectangle {
                    required property string modelData
                    Layout.fillWidth: true
                    implicitHeight: 28
                    radius: Theme.radius(6)
                    color: levelHover.hovered ? Theme.l2 : "transparent"
                    Accessible.role: Accessible.RadioButton
                    Accessible.name: modelData
                    Accessible.checked: modelData === chip.session.thinking
                    HoverHandler { id: levelHover }
                    TapHandler {
                        onTapped: {
                            popup.close()
                            chip.session.chooseThinking(modelData)
                        }
                    }
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 6
                        spacing: 6
                        Item {
                            implicitWidth: Theme.px(16)
                            implicitHeight: Theme.px(16)
                            Icon { anchors.centerIn: parent; visible: modelData === chip.session.thinking; shape: "check"; color: Theme.accent }
                        }
                        Label {
                            Layout.fillWidth: true
                            text: modelData
                            color: Theme.t1
                            font.pixelSize: Theme.px(13)
                        }
                    }
                }
            }
        }
    }
}
