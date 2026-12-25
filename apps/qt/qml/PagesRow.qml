import QtQuick

// The pages of the app's browser in one row, each with its ×, and New page after the last. More than there is room for
// scroll sideways, the shown one in sight: they made the whole panel wider than its place, and New page stood past its edge.
Flickable {
    id: row
    /** `[{id, title, url}]` */
    property var pages: []
    property string shownId: ""
    signal picked(string id)
    signal closed(string id)
    signal added()

    implicitHeight: line.implicitHeight
    contentWidth: line.implicitWidth
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.HorizontalFlick
    SideScroll {}

    // What was brought into sight last, and where that put the row: scrolled by hand since, it stays there; else it follows
    // a title that makes a page wider.
    property string brought: ""
    property real put: 0
    onShownIdChanged: Qt.callLater(row.bring)
    onWidthChanged: Qt.callLater(row.bring)
    /** Brings the shown page into sight, with what comes after it. */
    function bring() {
        const at = pages.findIndex((page) => page.id === shownId)
        const item = at === -1 ? null : items.itemAt(at)
        const what = [shownId, pages.length, width].join(" ")
        // A shorter title pulled it back to its new end: not by hand.
        const byHand = contentX !== put && !(contentX < put && contentX === contentWidth - width)
        // A page just made has no place yet: `positioningComplete` comes again.
        if (item === null || (what === brought && byHand) || (at > 0 && item.x === 0)) return
        brought = what
        const after = add.width + line.spacing
        contentX = Math.max(0, Math.min(item.x, Math.max(contentX, item.x + item.width + after - width)))
        put = contentX
    }

    Row {
        id: line
        spacing: 4
        onPositioningComplete: row.bring()
        Repeater {
            id: items
            // By place, so a title that changes makes no page anew.
            model: row.pages.length
            delegate: Row {
                id: page
                required property int index
                readonly property var modelData: row.pages[index] || ({})
                spacing: 2
                PanelButton {
                    width: Math.min(160, implicitWidth)
                    text: page.modelData.title || page.modelData.url || "New page"
                    choice: true
                    pressedLook: page.modelData.id === row.shownId
                    onClicked: row.picked(page.modelData.id)
                }
                PanelButton { text: "×"; tip: "Close " + (page.modelData.title || "the page"); onClicked: row.closed(page.modelData.id) }
            }
        }
        PanelButton {
            id: add
            text: "+"
            tip: "New page"
            onClicked: row.added()
        }
    }
}
