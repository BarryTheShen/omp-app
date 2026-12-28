import QtQuick
import QtQuick.Controls

// A tooltip placed by its owner (over a point of a graph), in the web's look.
ToolTip {
    id: tip
    delay: Theme.tipDelay
    horizontalPadding: 12
    verticalPadding: 6
    contentWidth: Math.min(Math.ceil(words.implicitWidth), 296)
    contentItem: TipWords { id: words; tip: tip }
    background: TipFace { tip: tip }
}
