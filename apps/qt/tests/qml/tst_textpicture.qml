import QtQuick
import QtTest

// A picture that comes in above what the reader looks at (`TextPicture`), in a thread's list and in a chat's: nothing
// that is read moves. Run with `tests/qml/run.sh`.
Item {
    id: window
    width: 400
    height: 600

    QtObject {
        id: server
        property string state: "connected"
        property string kept: ""
        property int asked: 0
        signal textPicture(string folder, string path, string picture)
        function showPicture(folder, path) { asked += 1; return kept }
    }
    QtObject {
        id: text
        property var session: server
        property string folder: "/w"
        property string followed: ""
        function follow(href) { followed = href }
    }
    component Reply: Column {
        width: 380
        Rectangle { width: 1; height: 300 }
        TextPicture { width: parent.width; height: implicitHeight; href: "a/look.png"; path: "a/look.png"; alt: "A look"; owner: text }
        Rectangle { objectName: "read"; width: 1; height: 1500 }
    }
    ListModel { id: rows; ListElement { name: "one" } ListElement { name: "two" } }
    Component {
        id: thread
        SteadyList {
            id: steady
            anchors.fill: parent
            model: rows
            delegate: SteadyRow { list: steady; sourceComponent: Reply {} }
        }
    }
    Component {
        id: chat
        ListView {
            property bool follow: false
            anchors.fill: parent
            model: 2
            cacheBuffer: 10000
            delegate: Reply {}
        }
    }
    Loader { id: shown; anchors.fill: parent }

    TestCase {
        name: "TextPicture"
        when: windowShown

        readonly property string big: JSON.stringify({ url: "", width: 1200, height: 1200 })

        function init() {
            shown.sourceComponent = undefined
            server.kept = ""
            server.asked = 0
        }
        function placeOf(name) {
            waitForRendering(shown.item)
            return Math.round(findChild(shown.item, name).mapToItem(window, 0, 0).y)
        }
        function test_whatIsReadStays_data() { return [{ tag: "a thread", list: thread }, { tag: "a chat", list: chat }] }
        function test_whatIsReadStays(data) {
            shown.sourceComponent = data.list
            const list = shown.item
            if (list.show) list.show(0)
            tryVerify(() => list.contentHeight > 3000)
            const picture = findChild(list, "text-picture")
            compare(picture.height, 200)
            // A little of the words under the picture is above the view already.
            if (list.go) list.go(700)
            else list.contentY = 700
            const before = placeOf("read")
            verify(before < 0)
            server.textPicture("/w", "a/look.png", big)
            // As wide as the text, and as high.
            verify(picture.width >= 380)
            compare(picture.height, picture.width)
            compare(placeOf("read"), before)
        }
        function test_oneInViewGrowsDown() {
            shown.sourceComponent = chat
            const before = findChild(shown.item, "text-picture").mapToItem(window, 0, 0).y
            server.textPicture("/w", "a/look.png", big)
            waitForRendering(shown.item)
            compare(findChild(shown.item, "text-picture").mapToItem(window, 0, 0).y, before)
            compare(shown.item.contentY, 0)
        }
        function test_oneSeenBeforeHasItsRoomFromTheStart() {
            server.kept = JSON.stringify({ url: "", width: 200, height: 100 })
            shown.sourceComponent = chat
            const picture = findChild(shown.item, "text-picture")
            compare(picture.height, 100)
            compare(findChild(picture, "picture-box").width, 200)
        }
        function test_oneThatIsNotShownSaysWhyAndItsClickOpensIt() {
            shown.sourceComponent = chat
            const picture = findChild(shown.item, "text-picture")
            server.textPicture("/w", "a/other.png", JSON.stringify({ why: "another's" }))
            compare(picture.why, "")
            server.textPicture("/w", "a/look.png", JSON.stringify({ why: "a/look.png is not in /w." }))
            compare(picture.height, 200)
            const box = findChild(picture, "picture-box")
            compare(box.Accessible.name, "A look")
            compare(box.Accessible.description, "a/look.png is not in /w.")
            mouseClick(box)
            compare(text.followed, "a/look.png")
        }
        // A start draws the chat before the line is there: what changed since is asked about once it is.
        function test_oneSeenBeforeIsAskedAboutOnceTheLineIsThere() {
            server.kept = JSON.stringify({ url: "", width: 200, height: 100 })
            server.state = "offline"
            shown.sourceComponent = chat
            const picture = findChild(shown.item, "text-picture")
            const asked = server.asked
            server.state = "connected"
            verify(server.asked > asked)
            compare(picture.height, 100)
            // Answered, it is not asked about again.
            server.textPicture("/w", "a/look.png", server.kept)
            const after = server.asked
            server.state = "offline"
            server.state = "connected"
            compare(server.asked, after)
        }
        function test_theLineWentBeforeItCame() {
            shown.sourceComponent = chat
            const asked = server.asked
            server.state = "offline"
            server.state = "connected"
            verify(server.asked > asked)
        }
    }
}
