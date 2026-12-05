import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "tours.mjs" as Tours

Item {
    id: overlay
    anchors.fill: parent
    visible: activeTour !== null
    z: 5000
    property var activeTour: null
    property int stepIndex: 0
    property var hostWindow
    property var targetItem: null
    readonly property var step: activeTour === null ? null : Tours.tourStep(activeTour, stepIndex)
    signal completed(string id)

    function findNamed(item, wanted) {
        if (!item || !item.visible) return null
        if (item.objectName === wanted) return item
        for (const child of item.childItems) {
            const found = findNamed(child, wanted)
            if (found) return found
        }
        return null
    }
    function start(tour) {
        activeTour = tour
        stepIndex = 0
        locate()
    }
    function locate() {
        targetItem = step && step.target ? findNamed(hostWindow.contentItem, step.target) : null
    }
    function move(delta) {
        stepIndex = Math.max(0, Math.min(activeTour.steps.length - 1, stepIndex + delta))
        locate()
    }
    function finish() {
        const id = activeTour.id
        activeTour = null
        targetItem = null
        completed(id)
    }
    onStepIndexChanged: locate()

    Rectangle {
        anchors.fill: parent
        color: "#99000000"
        MouseArea { anchors.fill: parent }
    }
    Rectangle {
        visible: overlay.targetItem !== null
        x: visible ? overlay.targetItem.mapToItem(overlay, 0, 0).x - 4 : 0
        y: visible ? overlay.targetItem.mapToItem(overlay, 0, 0).y - 4 : 0
        width: visible ? overlay.targetItem.width + 8 : 0
        height: visible ? overlay.targetItem.height + 8 : 0
        color: "transparent"
        border.color: Theme.accent
        border.width: 3
        radius: Theme.radius(8)
    }
    Rectangle {
        width: Math.min(440, overlay.width - 32)
        height: content.implicitHeight + 28
        x: (overlay.width - width) / 2
        y: overlay.targetItem === null ? (overlay.height - height) / 2
          : Math.min(overlay.height - height - 16,
                     overlay.targetItem.mapToItem(overlay, 0, overlay.targetItem.height).y + 12)
        radius: Theme.radius(12)
        color: Theme.card
        border.color: Theme.l3
        ColumnLayout {
            id: content
            anchors.fill: parent
            anchors.margins: 14
            spacing: 8
            Label { text: overlay.step ? overlay.step.title : ""; color: Theme.t1; font.pixelSize: Theme.px(16); font.weight: Font.DemiBold; wrapMode: Text.Wrap }
            Label { Layout.fillWidth: true; text: overlay.step ? overlay.step.text : ""; color: Theme.t2; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
            RowLayout {
                Layout.fillWidth: true
                Label { Layout.fillWidth: true; text: overlay.activeTour ? (overlay.stepIndex + 1) + " of " + overlay.activeTour.steps.length : ""; color: Theme.t3; font.pixelSize: Theme.px(12) }
                PanelButton { text: "Back"; enabled: overlay.stepIndex > 0; onClicked: overlay.move(-1) }
                PanelButton { text: overlay.activeTour && overlay.stepIndex + 1 === overlay.activeTour.steps.length ? "Done" : "Next"; onClicked: overlay.activeTour && overlay.stepIndex + 1 === overlay.activeTour.steps.length ? overlay.finish() : overlay.move(1) }
            }
        }
    }
}
