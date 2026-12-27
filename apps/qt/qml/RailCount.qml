import QtQuick
import app.omp.desktop

// How many wait, in a rail button's corner (`PanelRail.tsx`: `absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary
// px-1 text-[10px] leading-4`).
Rectangle {
    id: badge
    required property int count
    visible: count > 0
    x: parent.width - width + 2
    y: -2
    width: Math.max(16, words.implicitWidth + 8)
    height: 16
    radius: 8
    color: Theme.accentFill
    Label {
        id: words
        anchors.centerIn: parent
        text: badge.count
        color: "#ffffff"
        font.pixelSize: Theme.px(10)
        font.weight: Font.Medium
    }
}
