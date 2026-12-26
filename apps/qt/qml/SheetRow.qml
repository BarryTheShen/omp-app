import QtQuick

// A workbook's sheets by name, over its pages (the web's `SheetRow`): a press goes to that one, and the one in view is
// marked and in sight. More than there is room for scroll sideways, with a wheel too.
Flickable {
    id: row
    /** `{name}` each. */
    property var sheets: []
    property int shown: 0
    signal picked(int index)

    implicitHeight: line.height + 8
    contentWidth: line.width + 16
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    flickableDirection: Flickable.HorizontalFlick
    Accessible.role: Accessible.PageTabList
    Accessible.name: "Sheets"
    SideScroll {}
    WheelHandler {
        acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
        onWheel: (event) => {
            const turn = Math.abs(event.angleDelta.x) > Math.abs(event.angleDelta.y) ? event.angleDelta.x : event.angleDelta.y
            row.contentX = Math.max(0, Math.min(row.contentWidth - row.width, row.contentX - turn))
        }
    }

    onShownChanged: bring(shown)
    onSheetsChanged: Qt.callLater(row.bring, shown)
    onWidthChanged: Qt.callLater(row.bring, shown)
    /** Brings a sheet's name into sight, with a little of the next, which says that the row goes on. */
    function bring(at) {
        const tab = tabs.itemAt(at)
        if (tab === null || contentWidth <= width) {
            contentX = 0
            return
        }
        const left = tab.x + line.x
        const to = left - 24 < contentX ? left - 24 : Math.max(contentX, left + tab.width + 24 - width)
        contentX = Math.max(0, Math.min(contentWidth - width, to))
    }

    Row {
        id: line
        x: 8
        y: 4
        spacing: 4
        Repeater {
            id: tabs
            model: row.sheets.length
            delegate: PanelButton {
                required property int index
                width: Math.min(192, implicitWidth)
                text: row.sheets[index] === undefined ? "" : row.sheets[index].name
                choice: true
                words: Theme.t2
                checked: index === row.shown
                pressedLook: checked
                Accessible.role: Accessible.PageTab
                Accessible.selected: checked
                onActiveFocusChanged: if (activeFocus) row.bring(index)
                onClicked: row.picked(index)
            }
        }
    }
}
