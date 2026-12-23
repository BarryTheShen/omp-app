import QtQuick
import QtQuick.Controls

// A dialog's title, the web's `DialogTitle`: 16 px, medium.
Label {
    color: Theme.t1
    font.pixelSize: Theme.px(16)
    font.weight: Font.Medium
    wrapMode: Text.Wrap
    Accessible.role: Accessible.Heading
}
