import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "look.mjs" as Look

// Settings → App → Look, as the web's (`AppPage.tsx`, `LookScope.tsx`, `ThemeSwitch.tsx`, `StylePicker.tsx`):
// whose look this is (every device's, kept by the server, or this computer's own), light, dark or the system's, and the
// style. The themes (`ThemesSection`) and tool calls (`GroupToolsSection`) come after it.
LookPart {
    id: lookSection
    // Each style's card is in its own faces: one file at a time, as all of them held the window still for 0.2 s.
    Timer {
        interval: 1
        repeat: true
        running: Theme.moreFaces < Theme.facesOfStyles
        onTriggered: Theme.moreFaces += 1
    }
    /** Why the server did not take the last change; the look it keeps shows again. */
    property string problem: ""
    Connections {
        target: session
        function onLookSaid(problem) { lookSection.problem = problem }
    }

    Label {
        Layout.topMargin: 24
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
    AppLine {
        objectName: "theme"
        title: "Theme"
        words: "Match the system, or always light or dark. Light and Dark are the themes you pick below."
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
    // A segmented choice, as the web's toggle groups.
    component Segments: Rectangle {
        id: segments
        property var choices: []
        property string current: ""
        signal picked(string id)
        implicitWidth: segmentRow.implicitWidth + 6
        implicitHeight: segmentRow.implicitHeight + 6
        radius: Theme.radius(8)
        color: "transparent"
        border.color: Theme.l2
        Accessible.role: Accessible.Grouping
        Row {
            id: segmentRow
            x: 3
            y: 3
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
