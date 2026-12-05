import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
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

    spacing: 8
    Label {
        Layout.topMargin: 16
        text: "Look"
        color: Theme.t3
        font.pixelSize: Theme.small
        font.weight: Font.Medium
        Accessible.role: Accessible.Heading
    }
    // Whose look.
    RowLayout {
        Layout.fillWidth: true
        spacing: 12
        Label {
            Layout.fillWidth: true
            text: session.lookScope === "device" ? "Light or dark, the themes, the style and tool calls: this device's own"
                                                 : "Light or dark, the themes, the style and tool calls: the same on every device set to Every device"
            color: Theme.t3
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
        Segments {
            Accessible.name: "Whose look"
            choices: [{ id: "global", label: "Every device" }, { id: "device", label: "This device" }]
            current: session.lookScope === "device" ? "device" : "global"
            onPicked: (id) => session.chooseLookScope(id)
        }
    }
    // Light, dark or the system's.
    RowLayout {
        Layout.fillWidth: true
        spacing: 16
        ColumnLayout {
            Layout.fillWidth: true
            spacing: 2
            Label { text: "Theme"; color: Theme.t1; font.pixelSize: Theme.body }
            Label {
                Layout.fillWidth: true
                text: "Match the system, or always light or dark. Light and Dark are the themes you pick below."
                color: Theme.t3
                font.pixelSize: Theme.small
                wrapMode: Text.Wrap
            }
        }
        Segments {
            Accessible.name: "Theme"
            choices: [{ id: "system", label: "Match the system" }, { id: "light", label: "Light" }, { id: "dark", label: "Dark" }]
            current: lookSection.mode
            onPicked: (id) => lookSection.change({ themeMode: id })
        }
    }
    // The style.
    ColumnLayout {
        Layout.fillWidth: true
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
    Flow {
        Layout.fillWidth: true
        spacing: 8
        Accessible.role: Accessible.Grouping
        Accessible.name: "Style"
        Repeater {
            model: Look.STYLE_CARDS
            delegate: Rectangle {
                id: styleCard
                required property var modelData
                readonly property bool chosen: modelData.id === lookSection.styleId
                width: 196
                height: styleColumn.implicitHeight + 16
                radius: Theme.radius(8)
                color: styleHover.hovered ? Theme.l1 : "transparent"
                border.width: chosen ? 2 : 1
                border.color: chosen ? Theme.accent : Theme.l2
                Accessible.role: Accessible.RadioButton
                Accessible.name: modelData.name
                Accessible.checked: chosen
                HoverHandler { id: styleHover }
                TapHandler { onTapped: lookSection.change({ style: styleCard.modelData.id }) }
                ColumnLayout {
                    id: styleColumn
                    x: 10
                    y: 8
                    width: parent.width - 20
                    spacing: 2
                    Label { text: styleCard.modelData.name; color: Theme.t1; font.pixelSize: Theme.body; font.weight: Font.Medium }
                    Label {
                        Layout.fillWidth: true
                        text: styleCard.modelData.words
                        color: Theme.t3
                        font.pixelSize: Theme.small
                        wrapMode: Text.Wrap
                    }
                }
            }
        }
    }
    // Group tool calls.
    RowLayout {
        Layout.fillWidth: true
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
        Switch {
            checked: lookSection.look.groupTools !== false
            Accessible.name: "Group tool calls"
            onToggled: lookSection.change({ groupTools: checked })
        }
    }
    // The themes, dark then light, each a card in its own colours.
    Repeater {
        model: [{ mode: "dark", title: "Dark themes" }, { mode: "light", title: "Light themes" }]
        delegate: ColumnLayout {
            id: modeBlock
            required property var modelData
            Layout.fillWidth: true
            Layout.topMargin: 6
            spacing: 6
            Label { text: modeBlock.modelData.title; color: Theme.t2; font.pixelSize: Theme.small; font.weight: Font.Medium }
            Flow {
                Layout.fillWidth: true
                spacing: 10
                Repeater {
                    model: Look.GALLERY.filter((id) => ThemeData.themes[id] !== undefined && ThemeData.themes[id].mode === modeBlock.modelData.mode)
                    delegate: Column {
                        id: themeCard
                        required property string modelData
                        readonly property var theme: ThemeData.themes[modelData]
                        readonly property var colours: theme.colors
                        readonly property bool chosen: modelData === (modeBlock.modelData.mode === "dark" ? lookSection.darkId : lookSection.lightId)
                        spacing: 4
                        Accessible.role: Accessible.RadioButton
                        Accessible.name: chosen ? theme.name + ", your " + modeBlock.modelData.mode + " theme" : theme.name
                        Accessible.checked: chosen
                        // A small picture of the app in the theme: its page, a card with lines of text, its accent.
                        Rectangle {
                            width: 132
                            height: 76
                            radius: Theme.radius(8)
                            color: themeCard.colours.page
                            border.width: themeCard.chosen ? 2 : 1
                            border.color: themeCard.chosen ? Theme.accent : themeHover.hovered ? Theme.l4 : Theme.l2
                            HoverHandler { id: themeHover }
                            TapHandler { onTapped: session.changeLook(JSON.stringify(Look.pickedLook(lookSection.look, themeCard.modelData, modeBlock.modelData.mode))) }
                            Rectangle {
                                x: 10
                                y: 10
                                width: parent.width - 20
                                height: 34
                                radius: 4
                                color: themeCard.colours.card
                                border.color: themeCard.colours.l2
                                Rectangle { x: 8; y: 8; width: parent.width * 0.6; height: 4; radius: 2; color: themeCard.colours.t1 }
                                Rectangle { x: 8; y: 18; width: parent.width * 0.4; height: 4; radius: 2; color: themeCard.colours.t3 }
                            }
                            Rectangle { x: 10; y: 54; width: 26; height: 10; radius: 5; color: themeCard.colours.accent }
                            Rectangle { x: 42; y: 57; width: 40; height: 4; radius: 2; color: themeCard.colours.t2 }
                        }
                        Label {
                            width: 132
                            text: themeCard.theme.name
                            color: themeCard.chosen ? Theme.t1 : Theme.t2
                            font.pixelSize: Theme.small
                            elide: Text.ElideRight
                        }
                    }
                }
            }
        }
    }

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
