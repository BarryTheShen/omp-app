import QtQuick
import QtQuick.Controls

// The one tooltip every `ToolTip.text` in the app shows, given the web's look and place: 4 px over what it is about in its
// middle, or at its left where that says so (`property string tipSide: "left"`, the side panel's rail), at most 320 px
// wide. Qt turns it under what it is about where there is no room above.
Item {
    id: maker
    Component { id: face; TipFace {} }
    Component { id: words; TipWords {} }
    Component.onCompleted: {
        const tip = maker.ToolTip.toolTip
        if (tip === null || tip.background instanceof TipFace) return
        tip.horizontalPadding = 12
        tip.verticalPadding = 6
        tip.background = face.createObject(maker, { tip: tip })
        // Out of this item again before the tooltip has it: a popup takes over only words that have no parent.
        const said = words.createObject(maker, { tip: tip })
        said.parent = null
        tip.contentItem = said
        tip.contentWidth = Qt.binding(() => Math.min(Math.ceil(tip.contentItem.implicitWidth), 296))
        const beside = () => tip.parent["tipSide"] === "left"
        tip.x = Qt.binding(() => tip.parent === null ? 0
            : beside() ? -tip.implicitWidth - 4 : (tip.parent.width - tip.implicitWidth) / 2)
        tip.y = Qt.binding(() => tip.parent === null ? 0
            : beside() ? (tip.parent.height - tip.implicitHeight) / 2 : -tip.implicitHeight - 4)
    }
}
