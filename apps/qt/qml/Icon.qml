import QtQuick

// One of the web app's icons (lucide, as `apps/ui` draws them): `icons/<shape>.svg`, made from the web app's own icon set
// by `tools/lucide-icons.ts`, at the web's size and zoomed with the app, in the colour given (the text's by default). Drawn
// once for each size and colour (`cpp/pace.cpp`): Qt's IconImage looked each one up and coloured it again.
Item {
    id: icon
    /** lucide's file name, as in `tools/lucide-icons.ts`: "chevron-right", "x". */
    required property string shape
    /** The web's size in pixels (its size-3 is 12, size-3.5 14, size-4 16). */
    property real size: 16
    property color color: Theme.t1
    implicitWidth: Theme.px(size)
    implicitHeight: Theme.px(size)
    Accessible.ignored: true
    Image {
        anchors.fill: parent
        source: icon.shape === "" ? "" : "image://icons/" + icon.shape + "/" + String(icon.color).slice(1)
        sourceSize: Qt.size(icon.implicitWidth, icon.implicitHeight)
        // An icon that is not in the app (a name with no file) draws nothing: say so in the log each time
        // (`probe icon-missing`), so a blank where the web has an icon can be traced.
        onStatusChanged: if (status === Image.Error) console.warn("probe icon-missing " + JSON.stringify({ shape: icon.shape }))
    }
}
