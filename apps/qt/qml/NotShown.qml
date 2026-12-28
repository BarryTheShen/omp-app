import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// Why a file cannot be shown here, with the other ways to it beside it (the web's `NotShown`).
ColumnLayout {
    id: words
    required property string why
    signal opened()
    signal downloaded()
    spacing: 8
    Accessible.role: Accessible.AlertMessage
    Accessible.name: why
    Label {
        Layout.fillWidth: true
        text: words.why
        color: Theme.t2
        font.pixelSize: Theme.px(13)
        wrapMode: Text.Wrap
        Accessible.ignored: true
    }
    Flow {
        Layout.fillWidth: true
        spacing: 8
        PanelButton { text: "Open with the system's app"; raised: true; onClicked: words.opened() }
        PanelButton { text: "Download"; shape: "download"; raised: true; onClicked: words.downloaded() }
    }
    Item { Layout.fillHeight: true }
}
