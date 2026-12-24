import QtQuick
import QtQuick.Templates as T

// The app's words, on the web's lines: CSS gives each text size a line of its own height (`Theme.leading`), and Qt one of
// the font's, a pixel or so shorter, so a column of words stood higher with each line. A file has it in place of Qt's by
// importing `app.omp.desktop` last.
T.Label {
    color: Theme.t1
    linkColor: Theme.accent
    lineHeightMode: Text.FixedHeight
    lineHeight: Theme.leading(font.pixelSize > 0 ? font.pixelSize : font.pointSize * Theme.perPoint)
}
