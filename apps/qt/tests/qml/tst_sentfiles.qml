import QtQuick
import QtTest

// `SentFiles`: a sent file's chip opens it, by a press and by Enter.
Item {
    id: window
    width: 300
    height: 200
    property var opened: []
    SentFiles {
        id: sent
        width: 200
        files: [{ name: "Read <b>me</b>.docx", size: "12 KB" }, { name: "a name that is longer than the message is wide.pdf", size: "3 MB" }]
        onOpened: (name) => window.opened = window.opened.concat([name])
    }
    TestCase {
        name: "SentFiles"
        when: windowShown
        function chips() { return sent.children.filter((each) => each.modelData !== undefined) }
        function test_aChipOpensItsFile() {
            const [first, second] = chips()
            compare(first.Accessible.name, "Open Read <b>me</b>.docx")
            verify(second.width <= 200)
            mouseClick(first)
            first.forceActiveFocus(Qt.TabFocusReason)
            keyClick(Qt.Key_Tab)
            verify(second.activeFocus)
            keyClick(Qt.Key_Return)
            keyClick(Qt.Key_Space)
            compare(window.opened, [sent.files[0].name, sent.files[1].name, sent.files[1].name])
        }
    }
}
