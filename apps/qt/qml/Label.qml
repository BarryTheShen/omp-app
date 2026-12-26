import QtQuick
import QtQuick.Templates as T

// The app's words, on the web's lines: CSS gives each text size a line of its own height (`Theme.leading`), and Qt one of
// the font's, a pixel or so shorter, so a column of words stood higher with each line. A file has it in place of Qt's by
// importing `app.omp.desktop` last.
// Its words are shown as they are, tags and all, unless the label names another format: left to guess, Qt drew any text
// that looked like HTML as HTML, and fetched the pictures it named, from whatever address a chat, a title or a tool wrote.
T.Label {
    textFormat: Text.PlainText
    color: Theme.t1
    linkColor: Theme.accent
    lineHeightMode: Text.FixedHeight
    lineHeight: Theme.leading(font.pixelSize)
}
