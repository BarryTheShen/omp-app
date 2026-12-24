import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "look.mjs" as Look

// Settings → App → Look, as the web's (`AppPage.tsx`, `LookScope.tsx`, `ThemeSwitch.tsx`, `StylePicker.tsx`,
// `ThemeGallery.tsx`): whose look this is (every device's, kept by the server, or this computer's own), light, dark or
// the system's, the style, whether tool calls group, and the themes, each a card in its own colours. Every change goes
// through `session.changeLook`, which keeps it here or writes it to the server.
ColumnLayout {
    id: lookSection
    readonly property var look: Look.readLook(session.look)
    readonly property string mode: look.themeMode === "system" || look.themeMode === "light" ? look.themeMode : "dark"
    readonly property string darkId: typeof look.themeDark === "string" && ThemeData.themes[look.themeDark] !== undefined ? look.themeDark : "tern-dark"
    readonly property string lightId: typeof look.themeLight === "string" && ThemeData.themes[look.themeLight] !== undefined ? look.themeLight : "tern-light"
    readonly property string styleId: Look.styleOf(look, Theme.styles)

    function change(patch) {
        session.changeLook(JSON.stringify(Object.assign({}, look, patch)))
    }
    // Each style's card is in its own faces: one file at a time, as all of them held the window still for 0.2 s.
    Timer {
        interval: 1
        repeat: true
        running: Theme.moreFaces < Theme.facesOfStyles
        onTriggered: Theme.moreFaces += 1
    }
    /** The theme card the pointer rests on: the app shows in it. Each change draws all of the app again, so the cards a
     *  pointer passes, and those the page brings under it, do not count. */
    property string pointed: ""
    property point pointer: Qt.point(-1, -1)
    function moved(at) {
        const before = pointer
        pointer = at
        return !Motion.scrolling && (before.x !== at.x || before.y !== at.y)
    }
    onPointedChanged: rests.restart()
    Timer { id: rests; interval: 150; onTriggered: Theme.previewId = lookSection.pointed }
    /** Why the server did not take the last change; the look it keeps shows again. */
    property string problem: ""
    Connections {
        target: session
        function onLookSaid(problem) { lookSection.problem = problem }
    }

    spacing: 0
    Label {
        Layout.topMargin: 24
        Layout.bottomMargin: 4
        text: "Look"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    Label {
        Layout.fillWidth: true
        Layout.bottomMargin: 8
        visible: lookSection.problem !== ""
        text: lookSection.problem
        color: Theme.bad
        font.pixelSize: Theme.small
        wrapMode: Text.Wrap
        Accessible.role: Accessible.AlertMessage
    }
    // Whose look (`LookScopeSwitch`): the switch, then what it covers.
    RowLayout {
        Layout.fillWidth: true
        Layout.bottomMargin: 4
        spacing: 8
        Segments {
            Accessible.name: "Whose look"
            choices: [{ id: "global", label: "Every device" }, { id: "device", label: "This device" }]
            current: session.lookScope === "device" ? "device" : "global"
            onPicked: (id) => session.chooseLookScope(id)
        }
        Label {
            Layout.fillWidth: true
            text: session.lookScope === "device" ? "Light or dark, the themes, the style, tool calls and idle workspaces: this device's own"
                                                 : "Light or dark, the themes, the style, tool calls and idle workspaces: the same on every device set to Every device"
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
    }
    // Light, dark or the system's (`py-3`).
    RowLayout {
        objectName: "theme"
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        spacing: 16
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { text: "Theme"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "Match the system, or always light or dark. Light and Dark are the themes you pick below; point at one to see the app in it."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        ThemeSwitch {}
    }
    // The style (`pt-1`), its cards three to a row (`StylePicker`), each in its own style's faces.
    ColumnLayout {
        Layout.fillWidth: true
        Layout.topMargin: 4
        spacing: 2
        Label { text: "Style"; color: Theme.t1; font.pixelSize: Theme.body }
        Label {
            Layout.fillWidth: true
            text: "How the app is drawn: its type, shapes and spacing. Any style goes with any theme."
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
    }
    GridLayout {
        objectName: "style"
        id: styleGrid
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        columns: width < 480 ? 2 : 3
        columnSpacing: 8
        rowSpacing: 8
        Accessible.role: Accessible.Grouping
        Accessible.name: "Style"
        Repeater {
            model: Look.STYLE_CARDS
            delegate: Rectangle {
                id: styleCard
                required property var modelData
                readonly property bool chosen: modelData.id === lookSection.styleId
                readonly property string sansFace: modelData.id === "tern" ? Theme.geist.family : modelData.id === "roomy" ? Theme.systemSans : Theme.inter.family
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.preferredWidth: 1
                implicitHeight: styleColumn.implicitHeight + 26
                radius: Theme.radius(12)
                color: chosen ? Theme.raise : "transparent"
                border.color: chosen ? Theme.accentFill : styleHover.hovered ? Theme.l4 : Theme.l2
                Accessible.role: Accessible.RadioButton
                Accessible.name: modelData.name
                Accessible.checked: chosen
                HoverHandler { id: styleHover }
                TapHandler { onTapped: lookSection.change({ style: styleCard.modelData.id }) }
                ColumnLayout {
                    id: styleColumn
                    x: 13
                    y: 13
                    width: parent.width - 26
                    spacing: 4
                    Label { text: styleCard.modelData.name; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium; font.family: styleCard.sansFace }
                    Label {
                        Layout.fillWidth: true
                        text: styleCard.modelData.words
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        font.family: styleCard.modelData.id === "paper" ? Theme.sourceSerif.family : styleCard.sansFace
                        wrapMode: Text.Wrap
                    }
                }
            }
        }
    }
    // Group tool calls (`py-3`).
    RowLayout {
        objectName: "group-tools"
        Layout.fillWidth: true
        Layout.topMargin: 12
        Layout.bottomMargin: 12
        spacing: 16
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { text: "Group tool calls"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "Two or more tool calls in a row show as one line, with omp's short lines between them (“Checking the queue:”): what it is doing, and how many calls. Click it to see each call."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        AppSwitch {
            checked: lookSection.look.groupTools !== false
            Accessible.name: "Group tool calls"
            onToggled: lookSection.change({ groupTools: checked })
        }
    }
    // The themes, dark then light (`ThemeGallery`): cards at least 152 px wide, 12 apart, each the app in miniature in its
    // own colours over its name; the pointer on one shows the app in it, a click makes it the theme of its mode.
    ColumnLayout {
        objectName: "theme-gallery"
        Layout.fillWidth: true
        spacing: 20
        Repeater {
            model: [{ mode: "dark", title: "Dark themes" }, { mode: "light", title: "Light themes" }]
            delegate: ColumnLayout {
                id: modeBlock
                required property var modelData
                Layout.fillWidth: true
                spacing: 8
                Label { text: modeBlock.modelData.title; color: Theme.t3; font.pixelSize: Theme.small; font.weight: Font.Medium }
                GridLayout {
                    id: gallery
                    Layout.fillWidth: true
                    columns: Math.max(1, Math.floor((width + 12) / (152 + 12)))
                    columnSpacing: 12
                    rowSpacing: 12
                    Repeater {
                        model: Look.GALLERY.filter((id) => ThemeData.themes[id] !== undefined && ThemeData.themes[id].mode === modeBlock.modelData.mode)
                        delegate: Rectangle {
                            id: themeCard
                            required property string modelData
                            readonly property var theme: ThemeData.themes[modelData]
                            readonly property var k: theme.colors
                            readonly property bool chosen: modelData === (modeBlock.modelData.mode === "dark" ? lookSection.darkId : lookSection.lightId)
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
                            HoverHandler {
                                id: themeHover
                                onPointChanged: if (hovered && lookSection.moved(point.scenePosition)) lookSection.pointed = themeCard.modelData
                                onHoveredChanged: if (!hovered && lookSection.pointed === themeCard.modelData) lookSection.pointed = ""
                            }
                            TapHandler { onTapped: session.changeLook(JSON.stringify(Look.pickedLook(lookSection.look, themeCard.modelData, modeBlock.modelData.mode))) }
                            Component.onDestruction: if (Theme.previewId === modelData) Theme.previewId = ""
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
    }
    Rectangle { Layout.fillWidth: true; Layout.topMargin: 20; implicitHeight: 1; color: Theme.l1 }

    // A segmented choice, as the web's toggle groups.
    component Segments: Rectangle {
        id: segments
        property var choices: []
        property string current: ""
        signal picked(string id)
        implicitWidth: segmentRow.implicitWidth + 4
        implicitHeight: segmentRow.implicitHeight + 4
        radius: Theme.radius(8)
        color: "transparent"
        border.color: Theme.l2
        Accessible.role: Accessible.Grouping
        Row {
            id: segmentRow
            x: 2
            y: 2
            spacing: 2
            Repeater {
                model: segments.choices
                delegate: SettingRow.Segment {
                    required property var modelData
                    text: modelData.label
                    picked: segments.current === modelData.id
                    onClicked: if (!picked) segments.picked(modelData.id)
                }
            }
        }
    }
}
