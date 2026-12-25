import QtQuick
import QtQuick.Layouts

// A field of a form under its name, with a line on it where it needs one (the web's `Field` in `standing/Wakes.tsx`).
ColumnLayout {
    id: named
    property string label: ""
    property string hint: ""
    Layout.fillWidth: true
    spacing: 4
    Label { Layout.fillWidth: true; text: named.label; color: Theme.t2; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
    Label { Layout.fillWidth: true; visible: named.hint !== ""; text: named.hint; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
}
