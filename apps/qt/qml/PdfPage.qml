import QtQuick
import QtQuick.Pdf

// A PDF's pages one under another, scrolled and zoomed by Qt PDF's own view, as the web's PDF.js view (`PdfView.tsx`).
// A file of its own so the viewer loads it in a Loader: an app without Qt PDF still opens, and says the PDF can't be
// drawn here (`FileViewer.qml`).
PdfMultiPageView {
    id: pages
    /** The kept copy's `file://` address. */
    property url source: ""
    /** Qt PDF could not read it. */
    readonly property bool failed: pdf.status === PdfDocument.Error
    document: PdfDocument {
        id: pdf
        source: pages.source
    }
}
