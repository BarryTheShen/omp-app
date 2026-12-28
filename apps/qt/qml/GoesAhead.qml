import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop
import "threads.mjs" as T
import "mdblocks.mjs" as Md

// A question that goes ahead by itself: when and with what, how that is taken back, and the way to keep it for the person
// (the web's `GoesAhead.tsx`).
GridLayout {
    id: ahead
    /** `T.clockOf`'s; null: it waits for the person. */
    property var clock: null
    property double now: Date.now()
    signal waitWanted()
    visible: clock !== null
    columns: width >= Theme.px(224) + 12 + waits.implicitWidth ? 2 : 1
    columnSpacing: 12
    rowSpacing: 6
    RowLayout {
        Layout.fillWidth: true
        spacing: 6
        Icon { Layout.alignment: Qt.AlignTop; Layout.topMargin: 1; shape: "clock"; size: 14; color: Theme.t3 }
        Label {
            Layout.fillWidth: true
            text: ahead.clock === null ? "" : Md.escapeHtml(T.clockWords(ahead.clock, ahead.now))
                + " <font color=\"" + Theme.t3 + "\">To take it back: " + Md.escapeHtml(ahead.clock.undo) + "</font>"
            textFormat: Text.StyledText
            color: Theme.t2
            font.pixelSize: Theme.small
            wrapMode: Text.Wrap
        }
    }
    AppButton {
        id: waits
        variant: "outline"
        size: "sm"
        text: "Wait for me"
        onClicked: ahead.waitWanted()
    }
}
