import QtQuick
import QtTest

// `FileViewer` on a PDF and an Office file: the wait, the pages with their sheets, the words when there are none, and a
// changed file at the reader's place.
Item {
    id: window
    width: 600
    height: 500
    QtObject {
        id: session
        property string viewedFile: ""
        property string viewedColours: ""
        property string state: "connected"
        property string shares: ""
        property var asked: []
        signal fileSaved(string folder, string path, string outcome, string hash, string message)
        signal conflictSettled(string folder, string path, string outcome, string hash, string diskText, string copy, string message)
        signal filesActed(string action, string folder, string path, string detail, string code, string message)
        signal fileChanged(string folder, string path, string change)
        signal fileStatted(string folder, string path, string hash, bool gone)
        signal shareLinkMade(string id, string url, bool ended)
        signal sharesSaid(string action, string message)
        function homeFolder() { return "file:///nowhere" }
        function readShares() {}
        function statFile(folder, path) { asked = asked.concat(["stat"]) }
        function reloadFile(whole) { asked = asked.concat(["reload"]) }
        function openFileWithSystem() { asked = asked.concat(["system"]) }
        function keepUnsaved(folder, path, text, hash) {}
        function forgetUnsaved(folder, path) {}
        function closeFile() { viewedFile = "" }
    }
    FileViewer { id: viewer; anchors.fill: parent; session: session }

    TestCase {
        name: "FileViewer"
        when: windowShown
        function find(item, is) {
            for (const child of item.children) {
                if (child.visible && is(child)) return child
                const under = child.visible ? find(child, is) : null
                if (under !== null) return under
            }
            return null
        }
        function named(name) { return find(viewer, (each) => each.Accessible.name === name) }
        function says(words) { return find(viewer, (each) => each.text === words) }
        function show(name, more) {
            session.viewedFile = JSON.stringify(Object.assign({ folder: "/work", path: name, name: name, state: "shown", size: 1000 }, more))
        }
        function reading(name) { show(name, { state: "reading" }) }
        function init() { session.viewedFile = ""; session.asked = [] }

        function test_anOfficeFilesPages() {
            reading("table.xlsx")
            show("table.xlsx", { viewer: "pages", sheets: true, making: true })
            wait(50)
            compare(says("Making pages of it\u2026"), null)
            tryVerify(() => says("Making pages of it\u2026") !== null, 1000)
            show("table.xlsx", { viewer: "pages", sheets: true, hash: "one", pdf: String(Qt.resolvedUrl("pdfs/sheets.pdf")) })
            compare(says("Making pages of it\u2026"), null)
            tryVerify(() => named("Sheets") !== null, 5000)
            tryVerify(() => named("Page 1 of 12") !== null, 5000)
            wait(50)
            mouseClick(says("Food"))
            tryVerify(() => named("Page 4 of 12") !== null)
            // Changed on disk: said once, and the same sheet is in view.
            session.fileStatted("/work", "table.xlsx", "one", false)
            compare(session.asked, [])
            session.fileStatted("/work", "table.xlsx", "two", false)
            compare(session.asked, ["reload"])
            const sheet = named("Sheets").shown
            show("table.xlsx", { viewer: "pages", sheets: true, hash: "two", pdf: String(Qt.resolvedUrl("pdfs/sheets.pdf")) + "?2" })
            verify(says("Updated") !== null)
            show("table.xlsx", { viewer: "pages", sheets: true, hash: "two", pdf: String(Qt.resolvedUrl("pdfs/sheets.pdf")) })
            tryVerify(() => named("Sheets") !== null && named("Sheets").sheets.length === 12, 5000)
            compare(named("Sheets").shown, sheet)
        }
        function test_whyThereAreNone() {
            reading("broken.docx")
            const why = "LibreOffice could not read this file: it may be damaged, or have a password."
            show("broken.docx", { viewer: "pages", why: why })
            verify(named(why) !== null)
            compare(named(why).Accessible.role, Accessible.AlertMessage)
            mouseClick(find(named(why), (each) => each.text === "Open with the system's app"))
            compare(session.asked, ["system"])
            verify(find(named(why), (each) => each.text === "Download") !== null)
        }
        function test_aPdf() {
            reading("letters.pdf")
            show("letters.pdf", { viewer: "pdf", pdf: String(Qt.resolvedUrl("pdfs/letters.pdf")) })
            tryVerify(() => named("Page 1 of 40") !== null, 5000)
            compare(named("Sheets"), null)
            reading("broken.pdf")
            compare(named("Page 1 of 40"), null)
            show("broken.pdf", { viewer: "pdf", pdf: String(Qt.resolvedUrl("tst_fileviewer.qml")) })
            tryVerify(() => named("This PDF can't be drawn here: open it with the system's app.") !== null, 5000)
        }
        function test_soundAndWhatIsNone() {
            reading("tone.wav")
            show("tone.wav", { viewer: "audio", media: String(Qt.resolvedUrl("media/tone.wav")) })
            tryVerify(() => named("Play") !== null, 5000)
            reading("film.avi")
            show("film.avi", { viewer: "video", media: String(Qt.resolvedUrl("media/film.avi")) })
            tryVerify(() => {
                const picture = find(viewer, (each) => each.videoSink !== undefined)
                return picture !== null && picture.sourceRect.width === 32
            }, 5000, "its first picture")
            reading("none.mp4")
            compare(named("Play"), null)
            show("none.mp4", { viewer: "video", media: String(Qt.resolvedUrl("tst_fileviewer.qml")) })
            tryVerify(() => named("This video can't be played here: open it with the system's app.") !== null, 5000)
        }
        // A server without the call: an Office file is one that cannot be shown.
        function test_anOlderServersOfficeFile() {
            reading("letter.docx")
            show("letter.docx", { viewer: "other", size: 2048 })
            verify(find(viewer, (each) => /can't be shown here/.test(each.text || "")) !== null)
            compare(named("Zoom in"), null)
        }
        // Text read next is not "Updated" by the file before.
        function test_updatedIsSaidOfItsOwnFile() {
            reading("a.pdf")
            show("a.pdf", { viewer: "pdf", hash: "one", pdf: String(Qt.resolvedUrl("pdfs/letters.pdf")) })
            session.fileStatted("/work", "a.pdf", "two", false)
            reading("b.txt")
            show("b.txt", { viewer: "text", text: "words", hash: "b" })
            compare(viewer.status, "")
        }
    }
}
