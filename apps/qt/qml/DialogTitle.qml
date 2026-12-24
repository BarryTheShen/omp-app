import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import app.omp.desktop

// A dialog's title, the web's `DialogTitle`: 16 px, medium, its line no taller (`leading-none`).
Label {
    color: Theme.t1
    font.pixelSize: Math.round(16 * Theme.rem)
    lineHeight: font.pixelSize
    // Qt gives one line its face's height whatever `lineHeight` says.
    Layout.preferredHeight: lineCount * font.pixelSize
    verticalAlignment: Text.AlignVCenter
    font.weight: Font.Medium
    wrapMode: Text.Wrap
    Accessible.role: Accessible.Heading
}
