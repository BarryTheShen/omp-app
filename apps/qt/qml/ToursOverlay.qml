import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "keys.mjs" as KeyTable

Item {
    id: overlay
    anchors.fill: parent
    visible: activeTour !== null
    focus: visible
    z: 5000
    property var activeTour: null
    property var visibleSteps: []
    property int stepIndex: 0
    property var hostWindow
    property var targetItem: null
    readonly property var step: stepIndex >= 0 && stepIndex < visibleSteps.length ? visibleSteps[stepIndex] : null
    readonly property bool blocksPage: step !== null && !step.throughOverlay
    signal completed(string id)

    function findNamed(item, wanted) {
        if (!item || !item.visible) return null
        if (item.objectName === wanted) return item
        // `children`, QML's list of an item's child items, by index (Qt's JavaScript cannot walk a list property with
        // for…of); a child that is no item has none.
        const children = item.children || []
        for (let i = 0; i < children.length; i++) {
            const found = findNamed(children[i], wanted)
            if (found) return found
        }
        return null
    }
    // driver.js's look as the web's runner sets it: the page dimmed to 45 %, 6 px of room around the element.
    readonly property color dim: Qt.rgba(0, 0, 0, 0.45)
    readonly property real pad: 6
    /** Where targets are looked for: the window's items and its popups (menus and dialogs a step points into), which hang
     *  from its root, more than one item over its content. */
    function searchRoot() {
        let top = hostWindow.contentItem
        while (top.parent) top = top.parent
        return top
    }
    function richText(value) {
        const pieces = value.split(/(<b>|<\/b>|\{[^}]+\})/g)
        let result = ""
        for (const piece of pieces) {
            if (piece === "<b>" || piece === "</b>") result += piece
            else if (piece.length > 2 && piece[0] === "{" && piece[piece.length - 1] === "}") {
                const key = piece.slice(1, -1)
                const binding = KeyTable.binding(key)
                const printed = binding ? KeyTable.keycap(binding.hotkey) : key
                result += '<span style="border:1px solid ' + Theme.l1 + ';border-radius:4px;padding:0 4px;font-family:\'' + Theme.mono + '\';font-size:11px;color:' + Theme.t1 + '">' + escapeHtml(printed) + "</span>"
            } else result += escapeHtml(piece)
        }
        return result
    }
    function escapeHtml(value) {
        return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    }
    function locate() {
        targetItem = null
        targetWait.restart()
        find()
    }
    /**
     * The step's part, once it is in sight: a page that holds it further down is shown there first, and again while the
     * page still gets its rows, which take the part out of sight.
     */
    function find() {
        const wanted = step ? (step.qtTarget || step.target) : null
        const item = wanted ? findNamed(searchRoot(), wanted) : null
        if (item !== null) {
            let row = item
            while (row !== null && !(row instanceof SteadyRow)) row = row.parent
            const at = row === null ? 0 : item.mapToItem(row.list, 0, 0).y
            if (row !== null && (at < 0 || at + Math.min(item.height, 60) > row.list.height)) {
                if (targetWait.elapsed % 500 === 0) row.list.show(row.index, 60)
                return
            }
        }
        targetItem = item
    }
    /** Where the part is now: it moves with its page. */
    property rect spot: Qt.rect(0, 0, 0, 0)
    function follow() {
        const at = targetItem.mapToItem(overlay, 0, 0)
        spot = Qt.rect(at.x, at.y, targetItem.width, targetItem.height)
    }
    onTargetItemChanged: if (targetItem !== null) follow()
    Timer {
        interval: 100
        repeat: true
        running: overlay.visible && overlay.targetItem !== null
        onTriggered: overlay.follow()
    }
    function start(tour) {
        activeTour = tour
        visibleSteps = tour.steps.filter((item) => !item.phoneOnly && !item.tabletOnly)
        stepIndex = 0
        locate()
        if (tour.sandbox && hostWindow && hostWindow.appSession) {
            hostWindow.appSession.newWorkspace()
            Qt.callLater(() => hostWindow.chatSession.newChat())
        }
    }
    function move(delta) {
        const next = Math.max(0, Math.min(visibleSteps.length - 1, stepIndex + delta))
        if (next === stepIndex && delta > 0) { finish(); return }
        stepIndex = next
        locate()
    }
    function advance() {
        if (stepIndex + 1 >= visibleSteps.length) finish()
        else move(1)
    }
    function closeTour() {
        targetWait.stop()
        watchAction.stop()
        activeTour = null
        visibleSteps = []
        targetItem = null
    }
    function finish() {
        const id = activeTour.id
        closeTour()
        completed(id)
    }
    onStepIndexChanged: locate()
    Keys.onEscapePressed: closeTour()

    Timer {
        id: targetWait
        interval: 100
        repeat: true
        property int elapsed: 0
        onTriggered: {
            elapsed += interval
            overlay.find()
            if (elapsed >= 3000) stop()
        }
        onRunningChanged: if (running) elapsed = 0
    }
    Timer {
        id: watchAction
        interval: 100
        repeat: true
        running: overlay.visible && overlay.step
                 && (overlay.step.action.kind === "appears" || overlay.step.action.kind === "disappears")
        onTriggered: {
            const action = overlay.step.action
            const item = overlay.findNamed(overlay.searchRoot(), action.selector)
            if ((action.kind === "appears" && item !== null)
                    || (action.kind === "disappears" && item === null)) overlay.advance()
        }
    }
    // A step that waits for a key goes on when the app ran that key's action (`main.qml` keyUsed): a Shortcut of the
    // tour's own would make the key ambiguous, and Qt then runs neither (round 18).
    Connections {
        target: overlay.hostWindow
        enabled: !!(overlay.visible && overlay.step && overlay.step.action.kind === "keys")
        function onKeyUsed(key) { if (key === overlay.step.action.key) overlay.advance() }
    }

    // Four hit-testable scrims leave the highlighted item available to its own control. Through-overlay steps dim the
    // same area but deliberately leave every control available for the drag/click the step describes.
    Rectangle {
        visible: overlay.targetItem !== null
        x: 0; y: 0
        width: visible ? Math.max(0, overlay.spot.x - overlay.pad) : 0
        height: overlay.height
        color: overlay.dim
        MouseArea { anchors.fill: parent; enabled: overlay.blocksPage }
    }
    Rectangle {
        visible: overlay.targetItem !== null
        x: visible ? overlay.spot.x + overlay.spot.width + overlay.pad : 0
        y: 0
        width: visible ? Math.max(0, overlay.width - x) : 0
        height: overlay.height
        color: overlay.dim
        MouseArea { anchors.fill: parent; enabled: overlay.blocksPage }
    }
    Rectangle {
        visible: overlay.targetItem !== null
        x: visible ? overlay.spot.x - overlay.pad : 0
        y: 0
        width: visible ? overlay.spot.width + 2 * overlay.pad : 0
        height: visible ? Math.max(0, overlay.spot.y - overlay.pad) : 0
        color: overlay.dim
        MouseArea { anchors.fill: parent; enabled: overlay.blocksPage }
    }
    Rectangle {
        visible: overlay.targetItem !== null
        x: visible ? overlay.spot.x - overlay.pad : 0
        y: visible ? overlay.spot.y + overlay.spot.height + overlay.pad : 0
        width: visible ? overlay.spot.width + 2 * overlay.pad : 0
        height: visible ? Math.max(0, overlay.height - y) : 0
        color: overlay.dim
        MouseArea { anchors.fill: parent; enabled: overlay.blocksPage }
    }
    Rectangle {
        visible: overlay.blocksPage && overlay.targetItem === null
        anchors.fill: parent
        color: overlay.dim
        MouseArea { anchors.fill: parent }
    }
    Rectangle {
        visible: overlay.targetItem !== null
        // The accent ring (`outline: 2px solid var(--primary); outline-offset: 3px`).
        x: visible ? overlay.spot.x - 5 : 0
        y: visible ? overlay.spot.y - 5 : 0
        width: visible ? overlay.spot.width + 10 : 0
        height: visible ? overlay.spot.height + 10 : 0
        color: "transparent"
        border.color: Theme.accentFill
        border.width: 2
        radius: Theme.radius(13)
    }
    // A step that waits for a click: heard in the part itself, which has the same click. Over it, in a dialog, the click
    // went no further: Qt keeps a modal dialog's from what is not in it.
    TapHandler {
        parent: enabled ? overlay.targetItem : overlay
        enabled: overlay.targetItem !== null && overlay.step !== null && overlay.step.action.kind === "click"
        onTapped: Qt.callLater(overlay.advance)
    }
    // The popover (`.driver-popover.omp-tour`): 320 px at most, placed as driver.js tries the sides: under the element
    // when there is room, else over it, else to its left, else to its right (a tall element such as the chat list: beside
    // it, level with its top); its start at the element's start less the room; centred when there is no element or the
    // step says so; the arrow in its colour pointing at the element.
    Rectangle {
        id: popover
        readonly property bool placed: overlay.targetItem !== null && overlay.step !== null && !overlay.step.centred
        readonly property point at: placed ? Qt.point(overlay.spot.x, overlay.spot.y) : Qt.point(0, 0)
        readonly property bool below: placed && at.y + overlay.spot.height + overlay.pad + 10 + height + 10 <= overlay.height
        readonly property bool above: placed && !below && at.y - overlay.pad - 10 - height >= 10
        readonly property bool toLeft: placed && !below && !above && at.x - overlay.pad - 10 - width >= 10
        readonly property bool toRight: placed && !below && !above && !toLeft
                                        && at.x + overlay.spot.width + overlay.pad + 10 + width + 10 <= overlay.width
        /** Too big an element for any side: driver keeps the popover in the window, at its foot, without the arrow. */
        readonly property bool over: placed && !below && !above && !toLeft && !toRight
        readonly property bool beside: toLeft || toRight
        width: Math.min(320, overlay.width - 20)
        height: body.implicitHeight + 30
        x: !placed ? (overlay.width - width) / 2
            : toLeft ? at.x - overlay.pad - 10 - width
            : toRight ? at.x + overlay.spot.width + overlay.pad + 10
            : Math.max(10, Math.min(overlay.width - width - 10, at.x - overlay.pad))
        y: !placed ? (overlay.height - height) / 2
            : below ? at.y + overlay.spot.height + overlay.pad + 10
            : above ? at.y - overlay.pad - 10 - height
            : beside ? Math.max(10, Math.min(overlay.height - height - 10, at.y - overlay.pad))
            : Math.min(overlay.height - height - 10, at.y + overlay.spot.height - height)
        radius: Theme.radius(12)
        color: Theme.pop
        border.color: Theme.l2
        // The arrow: a square turned 45° half out of the popover's edge that faces the element.
        Rectangle {
            visible: popover.placed && !popover.over
            width: 10
            height: 10
            rotation: 45
            color: Theme.pop
            // Above or under: at the element's middle, no further than the popover's own middle (driver's arrow for a
            // popover aligned to the element's start). Beside: near the popover's top, where it is level with the element.
            x: popover.toLeft ? popover.width - 5
               : popover.toRight ? -5
               : Math.max(16, Math.min(popover.width / 2 - 5,
                    popover.at.x + overlay.spot.width / 2 - popover.x - 5))
            y: popover.beside ? 16 : popover.below ? -5 : popover.height - 5
            z: -1
        }
        ColumnLayout {
            id: body
            anchors.fill: parent
            anchors.margins: 15
            spacing: 0
            Label {
                Layout.fillWidth: true
                rightPadding: 24
                text: overlay.step ? overlay.step.title : ""
                color: Theme.t1
                font.pixelSize: Math.round(14 * Theme.rem)
                font.weight: Font.DemiBold
                wrapMode: Text.Wrap
            }
            Label {
                Layout.fillWidth: true
                Layout.topMargin: 8
                textFormat: Text.RichText
                text: overlay.step ? overlay.richText(overlay.step.text) : ""
                color: Theme.t3
                font.pixelSize: Theme.body
                wrapMode: Text.Wrap
                lineHeight: Math.round(Theme.body * 1.45)
                lineHeightMode: Text.FixedHeight
            }
            RowLayout {
                Layout.fillWidth: true
                Layout.topMargin: 15
                Label {
                    Layout.fillWidth: true
                    text: overlay.activeTour && overlay.step
                        ? "Step " + (overlay.stepIndex + 1) + " of " + overlay.visibleSteps.length : ""
                    color: Theme.t3
                    font.pixelSize: Theme.small
                }
                // Next, Skip or Done (`driver-popover-footer-btn`: the accent, radius 6, 4 × 10 px, 13 px).
                ToolButton {
                    id: nextButton
                    readonly property bool last: overlay.stepIndex + 1 >= overlay.visibleSteps.length
                    text: last ? "Done" : overlay.step && overlay.step.action.kind !== "next" ? "Skip" : "Next"
                    leftPadding: 10
                    rightPadding: 10
                    topPadding: 4
                    bottomPadding: 4
                    // The keys stay with the page: Esc closes the settings a step says to close, not only the tour.
                    focusPolicy: Qt.TabFocus
                    onClicked: last ? overlay.finish() : overlay.move(1)
                    contentItem: Label { text: nextButton.text; color: "white"; font.pixelSize: Theme.body; horizontalAlignment: Text.AlignHCenter }
                    background: Rectangle { radius: Theme.radius(6); color: nextButton.hovered ? Qt.lighter(Theme.accentFill, 1.1) : Theme.accentFill }
                }
            }
        }
        // The close mark (`driver-popover-close-btn`): muted, the text colour on hover.
        ToolButton {
            id: closeButton
            anchors.right: parent.right
            anchors.top: parent.top
            implicitWidth: 32
            implicitHeight: 28
            Accessible.name: "Close tour"
            focusPolicy: Qt.TabFocus
            onClicked: overlay.closeTour()
            contentItem: Item { Icon { anchors.centerIn: parent; shape: "x"; size: 12; color: closeButton.hovered ? Theme.t1 : Theme.t3 } }
            background: Item {}
        }
    }
}
