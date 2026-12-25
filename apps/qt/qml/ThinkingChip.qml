import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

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
    // The web's `sm` ghost button: 28 px, 10 px aside and its line, 0.8rem type.
    implicitHeight: 28
    leftPadding: 11
    rightPadding: 11
    Accessible.name: "Thinking: " + session.thinking
    ToolTip.visible: hovered && !popup.visible
    ToolTip.delay: Theme.tipDelay
    ToolTip.text: "Thinking"
    // The web's chip: a brain, then the level.
    contentItem: Row {
        spacing: 6
        Icon { anchors.verticalCenter: parent.verticalCenter; shape: "brain"; size: 14; color: chip.hovered || popup.visible ? Theme.t1 : Theme.t2 }
        Label {
            visible: !chip.compact
            anchors.verticalCenter: parent.verticalCenter
            text: chip.session.thinking
            color: chip.hovered || popup.visible ? Theme.t1 : Theme.t2
            font.pixelSize: Math.round(Theme.control)
            font.letterSpacing: Theme.tight(Theme.control)
            font.weight: Font.Medium
        }
    }
    background: Rectangle { radius: Theme.radius(6); color: chip.hovered || popup.visible ? Theme.l1 : "transparent" }
    onClicked: popup.visible ? popup.close() : popup.open()
    // Opened before a new chat was: omp answers once it is there.
    Connections {
        target: chip.session
        enabled: popup.visible
        function onChatIdChanged() { chip.session.readThinkingLevels() }
    }

    Popup {
        id: popup
        objectName: "thinking-menu"
        // Escape closes it and the arrows go through it, as in the web's menu.
        focus: true
        /** The level the arrows are at. */
        property int at: -1
        function choose(level) {
            popup.close()
            chip.session.chooseThinking(level)
        }
        y: -height - 6
        // Inside the window (see the model menu).
        margins: 8
        width: 176
        padding: 4
        onOpened: {
            chip.session.readThinkingLevels()
            at = (chip.levels || []).indexOf(chip.session.thinking)
        }
        background: PopSurface { radius: Theme.radius(8) }
        contentItem: ColumnLayout {
            spacing: 0
            focus: true
            Keys.onPressed: (event) => {
                const levels = chip.levels || []
                if (levels.length === 0) return
                if (event.key === Qt.Key_Down) popup.at = (popup.at + 1) % levels.length
                else if (event.key === Qt.Key_Up) popup.at = popup.at <= 0 ? levels.length - 1 : popup.at - 1
                else if (event.key === Qt.Key_Home) popup.at = 0
                else if (event.key === Qt.Key_End) popup.at = levels.length - 1
                else if ([Qt.Key_Return, Qt.Key_Enter, Qt.Key_Space].includes(event.key) && popup.at >= 0) popup.choose(levels[popup.at])
                else return
                event.accepted = true
            }
            Label {
                leftPadding: 6
                topPadding: 4
                bottomPadding: 4
                text: "Thinking"
                color: Theme.t3
                font.pixelSize: Theme.px(12)
                font.weight: Font.Medium
            }
            Label {
                visible: chip.levels === null || chip.levels.length === 0
                leftPadding: 6
                topPadding: 4
                bottomPadding: 4
                text: chip.levels === null ? "Reading the levels…" : "This model has no thinking levels."
                WaitProbe { name: "models: thinking levels"; screen: "chat"; waiting: chip.levels === null }
                color: Theme.t3
                font.pixelSize: Theme.px(13)
            }
            Repeater {
                model: chip.levels || []
                delegate: Rectangle {
                    required property string modelData
                    required property int index
                    Layout.fillWidth: true
                    implicitHeight: Theme.px(26)
                    radius: Theme.radius(6)
                    color: popup.at === index ? Theme.l1 : "transparent"
                    Accessible.role: Accessible.RadioButton
                    Accessible.name: modelData
                    Accessible.checked: modelData === chip.session.thinking
                    HoverHandler { onHoveredChanged: if (hovered) popup.at = index }
                    TapHandler { onTapped: popup.choose(modelData) }
                    // The chosen level's check at the row's end, as the web's menus have it.
                    RowLayout {
                        anchors.fill: parent
                        anchors.leftMargin: 6
                        anchors.rightMargin: 8
                        spacing: 6
                        Label {
                            Layout.fillWidth: true
                            text: modelData
                            color: Theme.t1
                            font.pixelSize: Theme.px(13)
                        }
                        Icon { visible: modelData === chip.session.thinking; shape: "check"; size: 16; color: Theme.t1 }
                    }
                }
            }
        }
    }
}
