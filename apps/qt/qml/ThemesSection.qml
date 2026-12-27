import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "look.mjs" as Look

// The themes, dark then light (`ThemeGallery`), each mode behind a line with the theme it has: cards at least 152 px
// wide, 12 apart, each the app in miniature in its own colours over its name; a click makes it the theme of its mode.
LookPart {
    id: themes
    objectName: "theme-gallery"
    Item { implicitHeight: 4 }
    Repeater {
        model: [{ mode: "dark", title: "Dark themes" }, { mode: "light", title: "Light themes" }]
        delegate: ColumnLayout {
            id: modeBlock
            required property var modelData
            readonly property string kept: modelData.mode === "dark" ? themes.darkId : themes.lightId
            Layout.fillWidth: true
            spacing: 0
            FoldLine {
                id: themesFold
                Layout.fillWidth: true
                text: modeBlock.modelData.title
                aside: ThemeData.themes[modeBlock.kept].name
                onClicked: open = !open
            }
            GridLayout {
                id: gallery
                Layout.fillWidth: true
                Layout.topMargin: 4
                Layout.bottomMargin: 16
                visible: themesFold.open
                columns: Math.max(1, Math.floor((width + 12) / (152 + 12)))
                columnSpacing: 12
                rowSpacing: 12
                Repeater {
                    model: !themesFold.open ? [] : Look.GALLERY.filter((id) => ThemeData.themes[id] !== undefined && ThemeData.themes[id].mode === modeBlock.modelData.mode)
                    delegate: Rectangle {
                        id: themeCard
                        required property string modelData
                        readonly property var theme: ThemeData.themes[modelData]
                        readonly property var k: theme.colors
                        readonly property bool chosen: modelData === modeBlock.kept
                        Layout.fillWidth: true
                        Layout.preferredWidth: 1
                        implicitHeight: 82 + nameRow.implicitHeight + 1
                        radius: Theme.radius(12)
                        color: k.panel
                        border.width: chosen ? 2 : 1
                        border.color: chosen ? k.accent : themeHover.hovered ? k.l4 : k.l3
                        clip: true
                        Accessible.role: Accessible.RadioButton
                        Accessible.name: chosen ? theme.name + ", your " + modeBlock.modelData.mode + " theme" : theme.name
                        Accessible.checked: chosen
                        HoverHandler { id: themeHover }
                        TapHandler { onTapped: session.changeLook(JSON.stringify(Look.pickedLook(themes.look, themeCard.modelData, modeBlock.modelData.mode))) }
                        // In its own theme's colours throughout (`data-theme` on the card). The app in miniature: the list, a pane with a reply, code's colours, the states, the box.
                        Rectangle {
                            x: 1
                            y: 1
                            width: parent.width - 2
                            height: 80
                            topLeftRadius: Theme.radius(11)
                            topRightRadius: Theme.radius(11)
                            color: themeCard.k.page
                            Column {
                                x: 6
                                y: 10
                                width: (parent.width - 12) * 0.22
                                spacing: 4
                                Rectangle { width: parent.width; height: 6; radius: 3; color: themeCard.k.l3 }
                                Rectangle { width: parent.width * 0.8; height: 6; radius: 3; color: themeCard.k.l4 }
                                Rectangle { width: parent.width; height: 6; radius: 3; color: themeCard.k.l3 }
                            }
                            Rectangle {
                                x: 6 + (parent.width - 12) * 0.22 + 6
                                y: 6
                                width: parent.width - x - 6
                                height: parent.height - 12
                                radius: 6
                                color: themeCard.k.panel
                                Column {
                                    x: 6
                                    y: 6
                                    width: parent.width - 12
                                    spacing: 4
                                    Rectangle { width: parent.width * 0.75; height: 6; radius: 3; color: themeCard.k.t1 }
                                    Row {
                                        spacing: 4
                                        Rectangle { width: 10; height: 6; radius: 3; color: themeCard.k["syn-keyword"] }
                                        Rectangle { width: 20; height: 6; radius: 3; color: themeCard.k["syn-string"] }
                                        Rectangle { width: 14; height: 6; radius: 3; color: themeCard.k["syn-function"] }
                                    }
                                    Row {
                                        spacing: 4
                                        topPadding: 2
                                        Repeater {
                                            model: ["ok", "warn", "bad", "live"]
                                            Rectangle { required property string modelData; width: 6; height: 6; radius: 3; color: themeCard.k[modelData] }
                                        }
                                    }
                                }
                                Rectangle {
                                    x: 6
                                    width: parent.width - 12
                                    y: parent.height - height - 6
                                    height: 16
                                    radius: 4
                                    color: themeCard.k.card
                                    border.color: themeCard.k.l2
                                    Rectangle { x: 4; anchors.verticalCenter: parent.verticalCenter; width: parent.width - 22; height: 4; radius: 2; color: themeCard.k.t4 }
                                    Rectangle { anchors.right: parent.right; anchors.rightMargin: 4; anchors.verticalCenter: parent.verticalCenter; width: 10; height: 10; radius: 2; color: themeCard.k["accent-fill"] }
                                }
                            }
                        }
                        Rectangle { y: 81; x: 1; width: parent.width - 2; height: 1; color: themeCard.k.l2 }
                        RowLayout {
                            id: nameRow
                            y: 82
                            x: 9
                            width: parent.width - 18
                            height: implicitHeight
                            spacing: 6
                            Label {
                                Layout.fillWidth: true
                                Layout.topMargin: 6
                                Layout.bottomMargin: 6
                                text: themeCard.theme.name
                                color: themeCard.k.t1
                                font.pixelSize: Theme.small
                                font.weight: Font.Medium
                                elide: Text.ElideRight
                            }
                            Icon { visible: themeCard.chosen; shape: "check"; size: 14; color: themeCard.k["accent-ink"] }
                        }
                    }
                }
            }
        }
    }
    Item { implicitHeight: 4 }
}
