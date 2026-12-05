import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "tours.mjs" as Tours

Popup {
    id: dialog
    property var appSession
    property var tourOverlay
    modal: true
    focus: true
    padding: 0
    width: Math.min(720, (parent ? parent.width : 760) - 32)
    height: Math.min(680, (parent ? parent.height : 720) - 32)
    x: parent ? (parent.width - width) / 2 : 0
    y: parent ? (parent.height - height) / 2 : 0
    onOpened: {
        if (!appSession) return
        for (const tour of Tours.TOURS)
            if (tour.supported) appSession.keepTourOffered(tour.id)
    }
    background: Rectangle { radius: Theme.radius(12); color: Theme.card; border.color: Theme.l3 }
    contentItem: ColumnLayout {
        spacing: 0
        objectName: "whats-new-list"
        Accessible.role: Accessible.Dialog
        Accessible.name: "What's new"
        ColumnLayout {
            Layout.fillWidth: true
            Layout.margins: 16
            spacing: 4
            Label { text: "What's new"; color: Theme.t1; font.pixelSize: Theme.title }
            Label { text: "Every update, newest first, with the tours that show it."; color: Theme.t3; font.pixelSize: Theme.small }
        }
        Rectangle { Layout.fillWidth: true; height: 1; color: Theme.l2 }
        ListView {
            id: updates
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            model: Tours.updatesNewestFirst(Tours.UPDATES)
            ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }
            delegate: Item {
                id: updateRow
                required property var modelData
                width: updates.width
                height: body.implicitHeight + 24
                ColumnLayout {
                    id: body
                    anchors.fill: parent
                    anchors.margins: 12
                    spacing: 5
                    Label { text: new Date(updateRow.modelData.when).toLocaleString(Qt.locale(), "MMM d, h:mm AP"); color: Theme.t3; font.pixelSize: Theme.small }
                    Label { Layout.fillWidth: true; text: updateRow.modelData.summary; color: Theme.t1; font.pixelSize: Theme.px(13); wrapMode: Text.Wrap }
                    Repeater {
                        model: updateRow.modelData.tours
                        delegate: RowLayout {
                            required property string modelData
                            readonly property var tour: Tours.TOURS.find((item) => item.id === modelData)
                            Layout.fillWidth: true
                            visible: tour !== undefined
                            Label { Layout.fillWidth: true; text: parent.tour ? parent.tour.title + " · " + parent.tour.minutes + " min" : ""; color: Theme.t2; font.pixelSize: Theme.px(13); elide: Text.ElideRight }
                            Label { visible: dialog.appSession && parent.tour && parent.tour.supported && dialog.appSession.tourDone(parent.tour.id); text: "Taken"; color: Theme.ok; font.pixelSize: Theme.small }
                            PanelButton {
                                text: "Take the tour"
                                visible: parent.tour && parent.tour.supported
                                Accessible.name: "Take the tour: " + (parent.tour ? parent.tour.title : "")
                                onClicked: {
                                    const selected = parent.tour
                                    dialog.close()
                                    if (selected) Qt.callLater(() => dialog.tourOverlay.start(selected))
                                }
                            }
                        }
                    }
                }
                Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.l2 }
            }
        }
    }
}
