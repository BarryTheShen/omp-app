import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "tours.mjs" as Tours

// The card at the foot of the chat list for what came since the person last looked, as the web's
// (`apps/ui/src/tour/WhatsNew.tsx`): on a first visit the guided tours, after an update the tours it brought, by name.
// "Take the tour" (or "tours") shows them one after another; "Later" leaves them in the What's new list; either way the
// card does not come back for them. "All updates" opens the list, and on a first visit "Set up Lantern Bay" the few
// questions that fit the app to how the person works. Offered tours are kept on this computer
// (`tours.json`, as the What's new list keeps them).
Rectangle {
    id: card
    required property var appSession
    required property var tourOverlay
    /** Opens the What's new list. */
    signal allUpdates()
    /** Opens the setup. */
    signal setUp()

    /** How many new tours the card names before "and n more" (the web's `NAMED`). */
    readonly property int named: 3
    property var pending: []
    property bool firstVisit: false
    /** The tours still to show after the one running, as "Take the tours" started them. */
    property var queue: []
    readonly property var shown: firstVisit ? pending.slice(0, 1) : pending
    /** In a low window only the heading and the tour's buttons (the web's `short`): the chats get the room first. */
    readonly property bool low: Window.height <= 700
    readonly property var updates: {
        const names = new Set(pending.map((tour) => tour.id))
        return Tours.UPDATES.filter((update) => update.tours.some((id) => names.has(id)))
    }

    /** Reads which tours are new from what this computer keeps: after the What's new list marked them, none are. */
    function refresh() {
        if (!appSession) return
        const supported = Tours.TOURS.filter((tour) => tour.supported)
        pending = supported.filter((tour) => !appSession.tourOffered(tour.id))
        firstVisit = !supported.some((tour) => appSession.tourOffered(tour.id))
    }
    function dismiss() {
        for (const tour of pending) appSession.keepTourOffered(tour.id)
        pending = []
    }
    function start() {
        const tours = shown.slice()
        dismiss()
        if (tours.length === 0) return
        queue = tours.slice(1)
        tourOverlay.start(tours[0])
    }
    Component.onCompleted: refresh()
    onAppSessionChanged: refresh()
    Connections {
        target: card.tourOverlay
        function onCompleted() {
            if (card.queue.length === 0) return
            const next = card.queue[0]
            card.queue = card.queue.slice(1)
            card.tourOverlay.start(next)
        }
    }

    objectName: "whats-new-card"
    visible: pending.length > 0
    // 12 px inside its line, as CSS counts a box's padding; 8 in a low window.
    implicitHeight: visible ? body.implicitHeight + 2 * body.anchors.margins : 0
    radius: Theme.radius(12)
    color: Theme.panel
    border.color: Theme.l2
    Accessible.role: Accessible.Grouping
    Accessible.name: "What's new"

    ColumnLayout {
        id: body
        anchors.fill: parent
        anchors.margins: card.low ? 9 : 13
        spacing: 4
        Label {
            Layout.fillWidth: true
            text: card.firstVisit ? "New: guided tours"
                : card.updates.length > 1 ? "New in " + card.updates.length + " updates" : "New in this update"
            color: Theme.t1
            font.pixelSize: Theme.body
            font.weight: Font.Medium
            elide: Text.ElideRight
        }
        Label {
            visible: card.firstVisit && !card.low
            Layout.fillWidth: true
            text: "Learn what's here by doing it, a step at a time, or set the app up for how you work first."
            color: Theme.t2
            font.pixelSize: Theme.px(12)
            wrapMode: Text.Wrap
        }
        Repeater {
            model: card.firstVisit || card.low ? [] : card.pending.slice(0, card.named)
            delegate: Label {
                required property var modelData
                Layout.fillWidth: true
                text: modelData.title
                color: Theme.t2
                font.pixelSize: Theme.px(12)
                elide: Text.ElideRight
            }
        }
        Label {
            visible: !card.firstVisit && !card.low && card.pending.length > card.named
            text: "and " + (card.pending.length - card.named) + " more"
            color: Theme.t3
            font.pixelSize: Theme.px(12)
        }
        AppButton {
            objectName: "whats-new-all"
            visible: !card.low
            Layout.topMargin: 4
            // As tall as its words (the web's `h-auto`).
            Layout.preferredHeight: Theme.px(16)
            variant: "link"
            size: "xs"
            words: Theme.t3
            text: "All updates"
            onClicked: card.allUpdates()
        }
        AppButton {
            objectName: "whats-new-set-up"
            visible: card.firstVisit && !card.low
            Layout.topMargin: 4
            Layout.fillWidth: true
            variant: "secondary"
            size: "sm"
            text: "Set up Lantern Bay"
            onClicked: {
                card.dismiss()
                card.setUp()
            }
        }
        RowLayout {
            Layout.topMargin: card.low ? 0 : 4
            Layout.fillWidth: true
            spacing: 8
            Item { Layout.fillWidth: true }
            AppButton {
                objectName: "whats-new-later"
                variant: "ghost"
                size: "sm"
                text: "Later"
                onClicked: card.dismiss()
            }
            AppButton {
                objectName: "whats-new-take"
                size: "sm"
                text: card.shown.length > 1 ? "Take the tours" : "Take the tour"
                onClicked: card.start()
            }
        }
    }
}
