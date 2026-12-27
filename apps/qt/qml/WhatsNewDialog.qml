import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "tours.mjs" as Tours

Popup {
    id: dialog
    property var appSession
    property var tourOverlay
    modal: true
    Overlay.modal: Scrim {}
    focus: true
    padding: 0
    // The web's list (`WhatsNewList.tsx`): a dialog at `sm:max-w-xl` (576 px), at most 80 % of the window tall.
    width: Math.min(576, (parent ? parent.width : 760) - 32)
    height: Math.min(listColumn.implicitHeight + updates.contentHeight + 2, (parent ? parent.height : 720) * 0.8)
    x: parent ? Math.round((parent.width - width) / 2) : 0
    y: parent ? Math.round((parent.height - height) / 2) : 0
    onOpened: {
        if (!appSession) return
        for (const tour of Tours.TOURS)
            if (tour.supported) appSession.keepTourOffered(tour.id)
    }
    background: PopSurface {}
    contentItem: ColumnLayout {
        spacing: 0
        objectName: "whats-new-list"
        Accessible.role: Accessible.Dialog
        Accessible.name: "What's new"
        // Its title and words (`px-5 pt-5 pb-3`), a line under them.
        ColumnLayout {
            id: listColumn
            Layout.fillWidth: true
            Layout.leftMargin: 20
            Layout.rightMargin: 48
            Layout.topMargin: 20
            Layout.bottomMargin: 12
            spacing: 4
            DialogTitle { text: "What's new" }
            Label { Layout.fillWidth: true; text: "Every update, newest first, with the tours that show it."; color: Theme.t3; font.pixelSize: Theme.small; wrapMode: Text.Wrap }
        }
        Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.l2 }
        ListView {
            id: updates
            SmoothScroll {}
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
            boundsBehavior: Flickable.StopAtBounds
            model: Tours.updatesNewestFirst(Tours.UPDATES)
            ScrollBar.vertical: AppScrollBar {}
            // Each update (`px-5 py-3`, a line under it): its time, what changed, and its tours with Take the tour.
            delegate: Item {
                id: updateRow
                required property var modelData
                required property int index
                width: updates.width
                height: body.implicitHeight + 24 + (index < updates.count - 1 ? 1 : 0)
                Column {
                    id: body
                    x: 20
                    y: 12
                    width: parent.width - 40
                    Label { text: new Date(updateRow.modelData.when).toLocaleString(Qt.locale("en_US"), "MMM d, h:mm AP"); color: Theme.t3; font.pixelSize: Theme.small; font.weight: Font.Medium }
                    Label { width: parent.width; topPadding: 2; height: 2 + lineCount * Theme.body * 1.4; text: updateRow.modelData.summary; color: Theme.t1; font.pixelSize: Theme.body; wrapMode: Text.Wrap }
                    Column {
                        width: parent.width
                        topPadding: 6
                        spacing: 4
                        Repeater {
                            model: updateRow.modelData.tours
                            delegate: RowLayout {
                                id: tourRow
                                required property string modelData
                                readonly property var tour: Tours.TOURS.find((item) => item.id === modelData)
                                width: parent.width
                                readonly property bool taken: dialog.appSession && tour !== undefined && tour.supported && dialog.appSession.tourDone(tour.id)
                                height: 28
                                visible: tour !== undefined
                                spacing: 8
                                Label {
                                    Layout.fillWidth: true
                                    textFormat: Text.StyledText
                                    text: tourRow.tour ? tourRow.tour.title.replace(/&/g, "&amp;").replace(/</g, "&lt;") + '<font color="' + Theme.t3 + '"> · ' + tourRow.tour.minutes + ' min</font>' : ""
                                    color: Theme.t2
                                    font.pixelSize: Theme.body
                                    elide: Text.ElideRight
                                }
                                RowLayout {
                                    visible: tourRow.taken
                                    spacing: 4
                                    Icon { shape: "check"; size: 14; color: Theme.ok }
                                    Label { text: "Taken"; color: Theme.ok; font.pixelSize: Theme.small }
                                }
                                AppButton {
                                    variant: "ghost"
                                    size: "sm"
                                    text: "Take the tour"
                                    visible: tourRow.tour && tourRow.tour.supported
                                    Accessible.name: "Take the tour: " + (tourRow.tour ? tourRow.tour.title : "")
                                    onClicked: {
                                        const selected = tourRow.tour
                                        dialog.close()
                                        if (selected) Qt.callLater(() => dialog.tourOverlay.start(selected))
                                    }
                                }
                            }
                        }
                    }
                }
                Rectangle { visible: updateRow.index < updates.count - 1; anchors.bottom: parent.bottom; width: parent.width; height: 1; color: Theme.l2 }
            }
        }
    }
    // The dialog's ×, at its top right over the title (the popup's own item: a child of the content's column would be
    // laid out under the list).
    AppButton {
        parent: dialog.contentItem.parent
        z: 1
        x: dialog.width - width - 8
        y: 8
        implicitWidth: 28
        variant: "ghost"
        size: "sm"
        shape: "x"
        Accessible.name: "Close"
        onClicked: dialog.close()
    }
}
